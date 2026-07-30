import { afterEach, describe, expect, test } from "bun:test";
import type { Host } from "@/types";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Traces } from "./traces";
import { runCommand } from "./utils";
import type { SshCommandClient } from "./ssh2-command-client";
import type { CommandRunner } from "./types";

const temporaryDirectories: string[] = [];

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

async function unavailableSshCommandClient(): Promise<SshCommandClient> {
  return {
    async run() {
      return { stdout: "", stderr: "not found", exitCode: 127 };
    },
    async close() {},
  };
}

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

    const result = await new Traces({
      home,
      runner,
      sshCommandClientFactory: unavailableSshCommandClient,
    }).syncHost(host);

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

  test("syncs remote OpenCode sessions over an ssh2 command client", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    const session = {
      id: "ses_remote",
      directory: "/home/alice/work",
      updated: 200,
    };
    const runner: CommandRunner = async () => ({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
    let clientClosed = false;
    const sshCommandClientFactory = async (): Promise<SshCommandClient> => ({
      async run(command) {
        return {
          stdout:
            command[1] === "export"
              ? JSON.stringify({ info: session })
              : JSON.stringify([session]),
          stderr: "",
          exitCode: 0,
        };
      },
      async close() {
        clientClosed = true;
      },
    });
    const host: Host = {
      kind: "ssh",
      name: "work",
      detail: "ssh · work",
      count: "—",
    };

    const result = await new Traces({
      home,
      mirrorRoot,
      runner,
      sshCommandClientFactory,
    }).syncHost(host);

    expect(result.syncedLocations).toContainEqual({
      agent: "opencode",
      name: "sessions",
    });
    expect(clientClosed).toBe(true);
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
      sshCommandClientFactory: unavailableSshCommandClient,
    }).syncHost(host);

    expect(result.syncedLocations.map((location) => location.agent)).toEqual([
      "claude",
    ]);
    expect(commands.map((command) => command[0])).toEqual(["ssh", "rsync"]);
    expect(commands[1]).toContain("work:~/.claude/projects/");
  });
});
