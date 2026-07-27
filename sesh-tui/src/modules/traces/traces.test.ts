import { afterEach, describe, expect, test } from "bun:test";
import type { Host } from "@/types";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Traces } from "./traces";
import type { CommandRunner } from "./types";

const temporaryDirectories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "sesh-traces-test-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("Traces", () => {
  test("syncs only available local JSON trace locations", async () => {
    const home = await temporaryDirectory();
    const mirrorRoot = join(home, "mirror");
    await mkdir(join(home, ".pi", "agent", "sessions"), {
      recursive: true,
    });
    const commands: string[][] = [];
    const runner: CommandRunner = async (command) => {
      commands.push(command);
      return { stdout: "", stderr: "", exitCode: 0 };
    };
    const host: Host = {
      kind: "local",
      name: "test-machine",
      detail: "local",
      count: "—",
    };

    const result = await new Traces({ home, mirrorRoot, runner }).syncHost(host);

    expect(result.syncedLocations.map((location) => location.agent)).toEqual([
      "pi",
    ]);
    expect(commands).toHaveLength(1);
    expect(commands[0]).toContain("--include=*.jsonl");
    expect(commands[0]).toContain(`${join(home, ".pi/agent/sessions")}/`);
    expect(commands[0]).toContain(`${join(mirrorRoot, "local/pi/sessions")}/`);
  });

  test("discovers remote locations before syncing them with rsync", async () => {
    const home = await temporaryDirectory();
    const commands: string[][] = [];
    const runner: CommandRunner = async (command) => {
      commands.push(command);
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
    expect(commands.map((command) => command[0])).toEqual(["ssh", "rsync"]);
    expect(commands[1]).toContain("work:~/.claude/projects/");
  });
});
