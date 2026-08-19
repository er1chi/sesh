import { afterEach, describe, expect, test } from "bun:test";
import type { Host } from "@/types";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Traces } from "./traces";
import { runCommand } from "./utils";
import type { CommandRunner } from "./types";

const temporaryDirectories: string[] = [];

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "sesh-traces-test-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("Traces", () => {
  test("maps remote traces beneath ~/.sesh/<host>", async () => {
    const home = await temporaryDirectory();
    const runner: CommandRunner = async (command) => ({
      stdout: "",
      stderr: command.at(-1)?.includes("opencode") ? "not found" : "",
      exitCode: command.at(-1)?.includes("opencode") ? 127 : 0,
    });
    const host: Host = {
      kind: "ssh",
      name: "work",
      detail: "ssh · work",
      count: "—",
    };

    const result = await new Traces({ home, runner }).syncHost(host);

    expect(result.destination).toBe(join(home, ".sesh", "work"));
  });

  test("syncs only available local JSON trace locations", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    await mkdir(join(home, ".pi", "agent", "sessions"), {
      recursive: true,
    });
    const commands: string[][] = [];
    const runner: CommandRunner = async (command) => {
      commands.push(command);
      return command[0] === "opencode"
        ? { stdout: "", stderr: "not found", exitCode: 127 }
        : { stdout: "", stderr: "", exitCode: 0 };
    };
    const host: Host = {
      kind: "local",
      name: "test-machine",
      detail: "local",
      count: "—",
    };

    const result = await new Traces({ home, mirrorRoot, runner }).syncHost(
      host,
    );

    expect(result.syncedLocations.map((location) => location.agent)).toEqual([
      "pi",
    ]);
    expect(commands).toHaveLength(2);
    expect(commands[0]).toContain("--include=*.jsonl");
    expect(commands[0]).toContain(`${join(home, ".pi/agent/sessions")}/`);
    expect(commands[0]).toContain(`${join(mirrorRoot, "local/pi/sessions")}/`);
  });

  test("syncs available trace locations concurrently", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    await Promise.all([
      mkdir(join(home, ".pi", "agent", "sessions"), { recursive: true }),
      mkdir(join(home, ".claude", "projects"), { recursive: true }),
    ]);
    const bothStarted = deferred();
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
    const host: Host = {
      kind: "local",
      name: "test-machine",
      detail: "local",
      count: "—",
    };

    const sync = new Traces({ home, mirrorRoot, runner }).syncHost(host);
    const concurrent = await Promise.race([
      bothStarted.promise.then(() => true),
      Bun.sleep(50).then(() => false),
    ]);
    release.resolve();
    await sync;

    expect(concurrent).toBe(true);
  });

  test("waits for every location before reporting a sync failure", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    await Promise.all([
      mkdir(join(home, ".pi", "agent", "sessions"), { recursive: true }),
      mkdir(join(home, ".claude", "projects"), { recursive: true }),
    ]);
    const bothStarted = deferred();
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
    const host: Host = {
      kind: "local",
      name: "test-machine",
      detail: "local",
      count: "—",
    };

    const outcome = new Traces({ home, mirrorRoot, runner })
      .syncHost(host)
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
    const host: Host = {
      kind: "local",
      name: "test-machine",
      detail: "local",
      count: "—",
    };
    const runner: CommandRunner = (command, environment) =>
      command[0] === "opencode"
        ? Promise.resolve({ stdout: "", stderr: "not found", exitCode: 127 })
        : runCommand(command, environment);

    await new Traces({ home, mirrorRoot, runner }).syncHost(host);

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
    const host: Host = {
      kind: "local",
      name: "test-machine",
      detail: "local",
      count: "—",
    };
    const runner: CommandRunner = (command, environment) =>
      command[0] === "opencode"
        ? Promise.resolve({ stdout: "", stderr: "not found", exitCode: 127 })
        : runCommand(command, environment);
    const traces = new Traces({ home, mirrorRoot, runner });

    await traces.syncHost(host);
    expect(await Bun.file(mirrored).exists()).toBe(true);

    await rm(source);
    await traces.syncHost(host);

    expect(await Bun.file(mirrored).exists()).toBe(false);
  });

  test("syncs OpenCode exports into the host trace directory", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    const session = {
      id: "ses_one",
      directory: "/Users/alice/work",
      updated: 200,
    };
    const commands: string[][] = [];
    const runner: CommandRunner = async (command) => {
      commands.push(command);
      return {
        stdout:
          command[1] === "export"
            ? JSON.stringify({ info: session })
            : JSON.stringify([session]),
        stderr: "",
        exitCode: 0,
      };
    };
    const host: Host = {
      kind: "local",
      name: "test-machine",
      detail: "local",
      count: "—",
    };

    const result = await new Traces({ home, mirrorRoot, runner }).syncHost(
      host,
    );

    expect(result.syncedLocations.map((location) => location.agent)).toEqual([
      "opencode",
    ]);
    expect(commands).toEqual([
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
    const session = {
      id: "ses_remote",
      directory: "/home/alice/work",
      updated: 200,
    };
    const commands: string[][] = [];
    const runner: CommandRunner = async (command) => {
      commands.push(command);
      const remoteCommand = command.at(-1) ?? "";
      return {
        stdout: remoteCommand.includes("opencode")
          ? remoteCommand.includes("export")
            ? JSON.stringify({ info: session })
            : JSON.stringify([session])
          : "",
        stderr: "",
        exitCode: 0,
      };
    };
    const host: Host = {
      kind: "ssh",
      name: "work",
      detail: "ssh · work",
      count: "—",
    };

    const result = await new Traces({ home, mirrorRoot, runner }).syncHost(
      host,
    );

    expect(result.syncedLocations).toContainEqual({
      agent: "opencode",
      name: "sessions",
    });
    expect(commands.every((command) => command[0] === "ssh")).toBe(true);
    const controlPath = commands[0]
      ?.find((part) => part.startsWith("ControlPath="))
      ?.slice("ControlPath=".length);
    expect(controlPath).toBeDefined();
    expect(
      commands
        .slice(0, 3)
        .every((command) => command.includes(`ControlPath=${controlPath}`)),
    ).toBe(true);
    expect(commands[3]).toContain(controlPath!);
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
    const runner: CommandRunner = async (command) => {
      commands.push(command);
      const remoteCommand = command.at(-1) ?? "";
      if (command[0] === "ssh" && remoteCommand.includes("opencode")) {
        return { stdout: "", stderr: "not found", exitCode: 127 };
      }
      return {
        stdout: command[0] === "ssh" ? ".claude/projects\n" : "",
        stderr: "",
        exitCode: 0,
      };
    };
    const host: Host = {
      kind: "ssh",
      name: "work",
      detail: "ssh · work",
      count: "—",
    };

    const result = await new Traces({
      home,
      mirrorRoot: join(home, "mirror"),
      runner,
    }).syncHost(host);

    expect(result.syncedLocations.map((location) => location.agent)).toEqual([
      "claude",
    ]);
    expect(commands.map((command) => command[0])).toEqual([
      "ssh",
      "rsync",
      "ssh",
      "ssh",
    ]);
    const controlPath = commands[0]
      ?.find((part) => part.startsWith("ControlPath="))
      ?.slice("ControlPath=".length);
    expect(controlPath).toBeDefined();
    expect(
      commands[1]?.find((part) => part.includes("ControlPath=")),
    ).toContain(controlPath);
    expect(commands[2]).toContain(`ControlPath=${controlPath}`);
    expect(commands[3]).toContain(controlPath!);
    expect(commands[1]).toContain("work:~/.claude/projects/");
  });
});
