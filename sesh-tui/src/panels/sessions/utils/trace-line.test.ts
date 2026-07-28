import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileUpTo, readLineAt } from "./trace-line";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("readFileUpTo", () => {
  test("reads documents within the size limit", () => {
    const directory = mkdtempSync(join(tmpdir(), "sesh-trace-file-"));
    temporaryDirectories.push(directory);
    const path = join(directory, "trace.json");
    writeFileSync(path, '{"messages":[]}');

    expect(readFileUpTo(path, 100)).toBe('{"messages":[]}');
    expect(readFileUpTo(path, 5)).toBeUndefined();
  });
});

describe("readLineAt", () => {
  test("reads a complete long JSONL record from its byte offset", () => {
    const directory = mkdtempSync(join(tmpdir(), "sesh-trace-line-"));
    temporaryDirectories.push(directory);
    const path = join(directory, "trace.jsonl");
    const firstLine = JSON.stringify({ type: "session" });
    const matchedLine = JSON.stringify({
      type: "message",
      message: { role: "user", content: "x".repeat(2_000) },
    });
    writeFileSync(path, `${firstLine}\n${matchedLine}\n`);

    expect(readLineAt(path, Buffer.byteLength(`${firstLine}\n`))).toBe(
      matchedLine,
    );
  });
});
