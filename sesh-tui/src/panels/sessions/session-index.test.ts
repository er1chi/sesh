import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionIndex } from "./session-index";

let temporaryRoot: string | undefined;

afterEach(async () => {
  if (temporaryRoot) {
    await rm(temporaryRoot, { recursive: true, force: true });
    temporaryRoot = undefined;
  }
});

describe("SessionIndex trace catalog", () => {
  test("indexes supported exports but not checkpoints or unsupported agents", async () => {
    temporaryRoot = await mkdtemp(join(tmpdir(), "sesh-session-index-"));
    const openCodeRoot = join(temporaryRoot, "local", "opencode");
    const sessionRoot = join(openCodeRoot, "--Users--alice--work");
    const geminiRoot = join(temporaryRoot, "local", "gemini", "tmp");
    await Promise.all([
      mkdir(sessionRoot, { recursive: true }),
      mkdir(geminiRoot, { recursive: true }),
    ]);
    await Promise.all([
      Bun.write(join(openCodeRoot, "updatedat.json"), '{"updated":200}'),
      Bun.write(join(sessionRoot, "ses_one.json"), '{"messages":[]}'),
      Bun.write(join(geminiRoot, "unsupported.json"), '{"messages":[]}'),
    ]);
    const index = await SessionIndex.create({
      root: temporaryRoot,
      sourceName: (host) => host,
    });

    try {
      const sessions = await index.list();
      expect(sessions).toHaveLength(1);
      expect(sessions[0]?.agent).toBe("opencode");
      expect(sessions[0]?.relativePath).toBe(
        "local/opencode/--Users--alice--work/ses_one.json",
      );
    } finally {
      index.destroy();
    }
  });
});
