import { afterEach, describe, expect, test } from "bun:test";
import type { Host } from "@/types";
import { deferred } from "@tests/utils/deferred";
import { TemporaryDirectories } from "@tests/utils/temporary-directories";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Traces } from "./traces";
import type { CommandRunner, TraceSyncResult } from "./types";
import { runCommand } from "./utils";

const temporaryDirectories = new TemporaryDirectories("sesh-traces-test-");
const localHost: Host = {
  kind: "local",
  name: "test-machine",
  detail: "local",
  count: "—",
};
const remoteHost: Host = {
  kind: "ssh",
  name: "work",
  detail: "ssh · work",
  count: "—",
};
const localTraceRunner: CommandRunner = (command, environment) =>
  command.includes("opencode")
    ? Promise.resolve({ stdout: "", stderr: "not found", exitCode: 127 })
    : runCommand(command, environment);

async function temporaryDirectory(): Promise<string> {
  return temporaryDirectories.create();
}

async function concurrentTraceFixture() {
  const home = await temporaryDirectory();
  const mirrorRoot = join(home, "mirror");
  await Promise.all([
    mkdir(join(home, ".pi", "agent", "sessions"), { recursive: true }),
    mkdir(join(home, ".claude", "projects"), { recursive: true }),
  ]);
  return { home, mirrorRoot, bothStarted: deferred() };
}

function expectSyncedAgents(
  result: TraceSyncResult,
  agents: TraceSyncResult["syncedLocations"][number]["agent"][],
): void {
  expect(result.syncedLocations.map((location) => location.agent)).toEqual(
    agents,
  );
}

function openCodeSession(id: string, directory: string) {
  return { id, directory, updated: 200 };
}

function recordingRunner(
  commands: string[][],
  runner: CommandRunner,
): CommandRunner {
  return async (command, environment) => {
    commands.push(command);
    return runner(command, environment);
  };
}

function sshControlPath(commands: string[][]): string | undefined {
  return commands[0]
    ?.find((part) => part.startsWith("ControlPath="))
    ?.slice("ControlPath=".length);
}

afterEach(() => temporaryDirectories.cleanup());

describe("Traces", () => {
  test("maps remote traces beneath ~/.sesh/<host>", async () => {
    const home = await temporaryDirectory();
    const runner: CommandRunner = async (command) => ({
      stdout: "",
      stderr: command.at(-1)?.includes("opencode") ? "not found" : "",
      exitCode: command.at(-1)?.includes("opencode") ? 127 : 0,
    });
    const result = await new Traces({ home, runner }).syncHost(remoteHost);

    expect(result.destination).toBe(join(home, ".sesh", "work"));
  });

  test("syncs only available local JSON trace locations", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    await mkdir(join(home, ".pi", "agent", "sessions"), {
      recursive: true,
    });
    const commands: string[][] = [];
    const runner = recordingRunner(commands, async (command) =>
      command.includes("opencode")
        ? { stdout: "", stderr: "not found", exitCode: 127 }
        : { stdout: "", stderr: "", exitCode: 0 },
    );
    const result = await new Traces({ home, mirrorRoot, runner }).syncHost(
      localHost,
    );

    expectSyncedAgents(result, ["pi"]);
    expect(commands).toHaveLength(2);
    expect(commands[0]).toContain("--include=*.jsonl");
    expect(commands[0]).toContain(`${join(home, ".pi/agent/sessions")}/`);
    expect(commands[0]).toContain(`${join(mirrorRoot, "local/pi/sessions")}/`);
  });

  test("syncs available trace locations concurrently", async () => {
    const { home, mirrorRoot, bothStarted } = await concurrentTraceFixture();
    const release = deferred();
    let started = 0;
    const runner: CommandRunner = async (command) => {
      if (command[0] === "rsync") {
        started++;
        if (started === 2) bothStarted.resolve();
        await release.promise;
        return { stdout: "", stderr: "", exitCode: 0 };
      }
      return { stdout: "", stderr: "not found", exitCode: 127 };
    };
    const sync = new Traces({ home, mirrorRoot, runner }).syncHost(localHost);
    const concurrent = await Promise.race([
      bothStarted.promise.then(() => true),
      Bun.sleep(50).then(() => false),
    ]);
    release.resolve();
    await sync;

    expect(concurrent).toBe(true);
  });

  test("waits for every location before reporting a sync failure", async () => {
    const { home, mirrorRoot, bothStarted } = await concurrentTraceFixture();
    const releaseSecond = deferred();
    let started = 0;
    const runner: CommandRunner = async (command) => {
      if (command[0] !== "rsync") {
        return { stdout: "", stderr: "not found", exitCode: 127 };
      }

      started++;
      if (started === 2) bothStarted.resolve();
      if (command.at(-2)?.includes(".pi/agent/sessions")) {
        return { stdout: "", stderr: "pi failed", exitCode: 1 };
      }
      await releaseSecond.promise;
      return { stdout: "", stderr: "", exitCode: 0 };
    };
    const outcome = new Traces({ home, mirrorRoot, runner })
      .syncHost(localHost)
      .then(
        () => "fulfilled" as const,
        () => "rejected" as const,
      );
    await bothStarted.promise;
    const settledEarly = await Promise.race([
      outcome.then(() => true),
      Bun.sleep(20).then(() => false),
    ]);
    releaseSecond.resolve();

    expect(settledEarly).toBe(false);
    expect(await outcome).toBe("rejected");
  });

  test("syncs Cursor transcripts nested beneath session directories", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    const relativeTranscript = join(
      "example-project",
      "agent-transcripts",
      "agent-session-id",
      "agent-session-id.jsonl",
    );
    const source = join(home, ".cursor", "projects", relativeTranscript);
    await mkdir(join(source, ".."), { recursive: true });
    await Bun.write(source, "{}\n");
    await new Traces({
      home,
      mirrorRoot,
      runner: localTraceRunner,
    }).syncHost(localHost);

    expect(
      await Bun.file(
        join(mirrorRoot, "local", "cursor", "projects", relativeTranscript),
      ).exists(),
    ).toBe(true);
  });

  test("removes a mirrored Claude trace deleted from the source", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    const source = join(
      home,
      ".claude",
      "projects",
      "example-project",
      "session.jsonl",
    );
    const mirrored = join(
      mirrorRoot,
      "local",
      "claude",
      "projects",
      "example-project",
      "session.jsonl",
    );
    await mkdir(join(home, ".claude", "projects", "example-project"), {
      recursive: true,
    });
    await Bun.write(source, "{}\n");
    const traces = new Traces({
      home,
      mirrorRoot,
      runner: localTraceRunner,
    });

    await traces.syncHost(localHost);
    expect(await Bun.file(mirrored).exists()).toBe(true);

    await rm(source);
    await traces.syncHost(localHost);

    expect(await Bun.file(mirrored).exists()).toBe(false);
  });

  test("syncs OpenCode exports into the host trace directory", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    const session = openCodeSession("ses_one", "/Users/alice/work");
    const commands: string[][] = [];
    const runner = recordingRunner(commands, async (command) => {
      let stdout = JSON.stringify([session]);
      if (command.at(-1) === "--version") stdout = "1.2.0";
      if (command.includes("export"))
        stdout = JSON.stringify({ info: session });
      return { stdout, stderr: "", exitCode: 0 };
    });
    const result = await new Traces({ home, mirrorRoot, runner }).syncHost(
      localHost,
    );

    expectSyncedAgents(result, ["opencode"]);
    expect(commands.map((command) => command.slice(4))).toEqual([
      ["opencode", "--version"],
      ["opencode", "session", "list", "--format", "json"],
      ["opencode", "export", "ses_one"],
    ]);
    expect(
      await Bun.file(
        join(
          mirrorRoot,
          "local",
          "opencode",
          "--Users--alice--work",
          "ses_one.json",
        ),
      ).json(),
    ).toEqual({ info: session });
  });

  test("syncs remote OpenCode sessions through OpenSSH", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    const session = openCodeSession("ses_remote", "/home/alice/work");
    const commands: string[][] = [];
    const runner = recordingRunner(commands, async (command) => {
      const remoteCommand = command.at(-1) ?? "";
      let stdout = "";
      if (remoteCommand.includes("opencode")) {
        stdout = JSON.stringify([session]);
        if (remoteCommand.includes("--version")) stdout = "1.2.0";
        if (remoteCommand.includes("export"))
          stdout = JSON.stringify({ info: session });
      }
      return { stdout, stderr: "", exitCode: 0 };
    });
    const result = await new Traces({ home, mirrorRoot, runner }).syncHost(
      remoteHost,
    );

    expect(result.syncedLocations).toContainEqual({
      agent: "opencode",
      name: "sessions",
    });
    expect(commands.every((command) => command[0] === "ssh")).toBe(true);
    const controlPath = sshControlPath(commands);
    expect(controlPath).toBeDefined();
    expect(
      commands
        .slice(0, 4)
        .every((command) => command.includes(`ControlPath=${controlPath}`)),
    ).toBe(true);
    expect(commands[4]).toContain(controlPath!);
    expect(commands[1]).toContain("work");
    expect(commands[1]?.at(-1)).toContain('exec "$SHELL" -lic');
    expect(
      await Bun.file(
        join(
          mirrorRoot,
          "work",
          "opencode",
          "--home--alice--work",
          "ses_remote.json",
        ),
      ).json(),
    ).toEqual({ info: session });
  });

  test("discovers remote locations before syncing them with rsync", async () => {
    const home = await temporaryDirectory();
    const commands: string[][] = [];
    const runner = recordingRunner(commands, async (command) => {
      const remoteCommand = command.at(-1) ?? "";
      if (command[0] === "ssh" && remoteCommand.includes("opencode")) {
        return { stdout: "", stderr: "not found", exitCode: 127 };
      }
      return {
        stdout: command[0] === "ssh" ? ".claude/projects\n" : "",
        stderr: "",
        exitCode: 0,
      };
    });
    const result = await new Traces({
      home,
      mirrorRoot: join(home, "mirror"),
      runner,
    }).syncHost(remoteHost);

    expect(result.syncedLocations.map((location) => location.agent)).toEqual([
      "claude",
    ]);
    expect(commands.map((command) => command[0])).toEqual([
      "ssh",
      "rsync",
      "ssh",
      "ssh",
    ]);
    const controlPath = sshControlPath(commands);
    expect(controlPath).toBeDefined();
    expect(
      commands[1]?.find((part) => part.includes("ControlPath=")),
    ).toContain(controlPath);
    expect(commands[2]).toContain(`ControlPath=${controlPath}`);
    expect(commands[3]).toContain(controlPath!);
    expect(commands[1]).toContain("work:~/.claude/projects/");
  });
});
