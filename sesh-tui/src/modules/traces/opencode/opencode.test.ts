import { afterEach, describe, expect, test } from "bun:test";
import {
  type IOpencode,
  OpencodeUnavailableError,
  type OpencodeSessionSummary,
} from "@/lib/opencode/opencode";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpencodeSync, type OpencodeSyncResult } from "./opencode";

const temporaryDirectories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "sesh-opencode-test-"));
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

function clientFor(
  sessions: OpencodeSessionSummary[],
  exports: string[] = [],
): IOpencode {
  return {
    async listSessions() {
      return sessions;
    },
    async exportSession(sessionId) {
      exports.push(sessionId);
      return JSON.stringify({ info: { id: sessionId } });
    },
  };
}

function session(
  id: string,
  updated: number,
  directory = "/Users/alice/work",
): OpencodeSessionSummary {
  return { id, directory, updated };
}

function syncOpenCode(options: {
  hostRoot: string;
  client: IOpencode;
}): Promise<OpencodeSyncResult> {
  return new OpencodeSync(options).sync();
}

describe("OpencodeSync", () => {
  test("exports every session on the initial sync and writes a manifest", async () => {
    const hostRoot = await temporaryDirectory();
    const exports: string[] = [];
    const sessions = [
      session("ses_one", 200),
      session("ses_two", 100, "/Users/alice/other"),
    ];

    const result = await syncOpenCode({
      hostRoot,
      client: clientFor(sessions, exports),
    });

    expect(result).toEqual({
      status: "synced",
      exported: 2,
      removed: 0,
      total: 2,
    });
    expect(exports).toEqual(["ses_one", "ses_two"]);
    expect(
      await Bun.file(
        join(hostRoot, "opencode", "--Users--alice--work", "ses_one.json"),
      ).json(),
    ).toEqual({ info: { id: "ses_one" } });
    expect(
      JSON.parse(
        await readFile(join(hostRoot, ".sync", "opencode.json"), "utf8"),
      ),
    ).toEqual({
      version: 1,
      sessions: {
        ses_one: {
          updated: 200,
          directory: "/Users/alice/work",
          relativePath: "opencode/--Users--alice--work/ses_one.json",
        },
        ses_two: {
          updated: 100,
          directory: "/Users/alice/other",
          relativePath: "opencode/--Users--alice--other/ses_two.json",
        },
      },
    });
  });

  test("fast-exits without exports when the manifest and files match", async () => {
    const hostRoot = await temporaryDirectory();
    const sessions = [session("ses_one", 200)];
    await syncOpenCode({ hostRoot, client: clientFor(sessions) });
    const exports: string[] = [];

    const result = await syncOpenCode({
      hostRoot,
      client: clientFor(sessions, exports),
    });

    expect(result).toEqual({
      status: "unchanged",
      exported: 0,
      removed: 0,
      total: 1,
    });
    expect(exports).toEqual([]);
  });

  test("replaces a manifest whose sessions value is not a record", async () => {
    const hostRoot = await temporaryDirectory();
    const syncRoot = join(hostRoot, ".sync");
    const manifestPath = join(syncRoot, "opencode.json");
    await mkdir(syncRoot);
    await Bun.write(manifestPath, JSON.stringify({ version: 1, sessions: [] }));

    const result = await syncOpenCode({
      hostRoot,
      client: clientFor([]),
    });

    expect(result).toEqual({
      status: "empty",
      exported: 0,
      removed: 0,
      total: 0,
    });
    expect(await Bun.file(manifestPath).json()).toEqual({
      version: 1,
      sessions: {},
    });
  });

  test("exports only sessions whose metadata changed", async () => {
    const hostRoot = await temporaryDirectory();
    await syncOpenCode({
      hostRoot,
      client: clientFor([session("ses_one", 100), session("ses_two", 100)]),
    });
    const exports: string[] = [];

    const result = await syncOpenCode({
      hostRoot,
      client: clientFor(
        [session("ses_one", 100), session("ses_two", 200)],
        exports,
      ),
    });

    expect(result.exported).toBe(1);
    expect(exports).toEqual(["ses_two"]);
  });

  test("removes deleted sessions and obsolete paths after directory moves", async () => {
    const hostRoot = await temporaryDirectory();
    await syncOpenCode({
      hostRoot,
      client: clientFor([
        session("ses_move", 100, "/work/old"),
        session("ses_delete", 100, "/work/gone"),
      ]),
    });
    const exports: string[] = [];

    const result = await syncOpenCode({
      hostRoot,
      client: clientFor([session("ses_move", 200, "/work/new")], exports),
    });

    expect(result).toEqual({
      status: "synced",
      exported: 1,
      removed: 2,
      total: 1,
    });
    expect(exports).toEqual(["ses_move"]);
    expect(
      await Bun.file(
        join(hostRoot, "opencode", "--work--new", "ses_move.json"),
      ).exists(),
    ).toBe(true);
    expect(
      await Bun.file(
        join(hostRoot, "opencode", "--work--old", "ses_move.json"),
      ).exists(),
    ).toBe(false);
    expect(
      await Bun.file(
        join(hostRoot, "opencode", "--work--gone", "ses_delete.json"),
      ).exists(),
    ).toBe(false);
  });

  test("re-exports a session when its mirrored file is missing", async () => {
    const hostRoot = await temporaryDirectory();
    const sessions = [session("ses_one", 200)];
    await syncOpenCode({ hostRoot, client: clientFor(sessions) });
    await rm(
      join(hostRoot, "opencode", "--Users--alice--work", "ses_one.json"),
    );
    const exports: string[] = [];

    const result = await syncOpenCode({
      hostRoot,
      client: clientFor(sessions, exports),
    });

    expect(result.exported).toBe(1);
    expect(exports).toEqual(["ses_one"]);
  });

  test("removes mirrored exports when the remote session list becomes empty", async () => {
    const hostRoot = await temporaryDirectory();
    await syncOpenCode({
      hostRoot,
      client: clientFor([session("ses_one", 100)]),
    });

    const result = await syncOpenCode({
      hostRoot,
      client: clientFor([]),
    });

    expect(result).toEqual({
      status: "synced",
      exported: 0,
      removed: 1,
      total: 0,
    });
    expect(
      await Bun.file(
        join(hostRoot, "opencode", "--Users--alice--work", "ses_one.json"),
      ).exists(),
    ).toBe(false);
  });

  test("leaves mirrored exports intact when OpenCode is unavailable", async () => {
    const hostRoot = await temporaryDirectory();
    const sessions = [session("ses_one", 100)];
    await syncOpenCode({ hostRoot, client: clientFor(sessions) });
    const client: IOpencode = {
      async listSessions() {
        throw new OpencodeUnavailableError();
      },
      async exportSession() {
        throw new Error("not used");
      },
    };

    const result = await syncOpenCode({ hostRoot, client });

    expect(result).toEqual({
      status: "unavailable",
      exported: 0,
      removed: 0,
      total: 0,
    });
    expect(
      await Bun.file(
        join(hostRoot, "opencode", "--Users--alice--work", "ses_one.json"),
      ).exists(),
    ).toBe(true);
  });

  test("does not advance the manifest or alter existing exports on failure", async () => {
    const hostRoot = await temporaryDirectory();
    await syncOpenCode({
      hostRoot,
      client: clientFor([session("ses_one", 100)]),
    });
    const manifestPath = join(hostRoot, ".sync", "opencode.json");
    const manifestBefore = await readFile(manifestPath, "utf8");
    const client: IOpencode = {
      async listSessions() {
        return [session("ses_one", 200)];
      },
      async exportSession() {
        throw new Error("export failed");
      },
    };

    await expect(syncOpenCode({ hostRoot, client })).rejects.toThrow(
      "export failed",
    );
    expect(await readFile(manifestPath, "utf8")).toBe(manifestBefore);
    expect(
      await Bun.file(
        join(hostRoot, "opencode", "--Users--alice--work", "ses_one.json"),
      ).json(),
    ).toEqual({ info: { id: "ses_one" } });
  });
});
