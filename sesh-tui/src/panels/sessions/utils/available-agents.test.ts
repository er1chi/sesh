import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  discoverAvailableAgents,
  hostDirectoryFromRelativePath,
} from "./available-agents";

let temporaryRoot: string | undefined;

afterEach(async () => {
  if (temporaryRoot) {
    await rm(temporaryRoot, { recursive: true, force: true });
    temporaryRoot = undefined;
  }
});

describe("discoverAvailableAgents", () => {
  test("returns sorted agent directory names for a host", async () => {
    temporaryRoot = await mkdtemp(join(tmpdir(), "sesh-agents-"));
    const hostRoot = join(temporaryRoot, "work");
    await Promise.all([
      mkdir(join(hostRoot, "pi"), { recursive: true }),
      mkdir(join(hostRoot, "cursor"), { recursive: true }),
      mkdir(join(hostRoot, "codex"), { recursive: true }),
      mkdir(join(hostRoot, "gemini"), { recursive: true }),
      mkdir(join(hostRoot, ".rsync-partial"), { recursive: true }),
      Bun.write(join(hostRoot, "not-an-agent"), "file"),
    ]);

    expect(await discoverAvailableAgents(temporaryRoot, "work")).toEqual([
      "codex",
      "cursor",
      "pi",
    ]);
  });

  test("returns an empty list when the host directory is absent", async () => {
    temporaryRoot = await mkdtemp(join(tmpdir(), "sesh-agents-"));

    expect(await discoverAvailableAgents(temporaryRoot, "missing")).toEqual([]);
  });
});

describe("hostDirectoryFromRelativePath", () => {
  test("reads the host directory from mirrored trace paths", () => {
    expect(
      hostDirectoryFromRelativePath("remote%20host/pi/sessions/trace.jsonl"),
    ).toBe("remote%20host");
    expect(
      hostDirectoryFromRelativePath("local\\codex\\sessions\\trace.jsonl"),
    ).toBe("local");
  });
});
