import { afterEach, describe, expect, test } from "bun:test";
import { TemporaryDirectories } from "@tests/utils/temporary-directories";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  discoverAvailableAgents,
  hostDirectoryFromRelativePath,
} from "./available-agents";

const temporaryDirectories = new TemporaryDirectories("sesh-agents-");

afterEach(() => temporaryDirectories.cleanup());

describe("discoverAvailableAgents", () => {
  test("returns sorted agent directory names for a host", async () => {
    const temporaryRoot = await temporaryDirectories.create();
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
    const temporaryRoot = await temporaryDirectories.create();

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
