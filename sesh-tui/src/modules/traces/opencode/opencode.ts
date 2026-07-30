import {
  OpenCodeUnavailableError,
  type OpenCodeClient,
  type OpenCodeSessionSummary,
} from "@/lib/opencode/opencode";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";

const manifestVersion = 1;
const manifestDirectoryName = ".sync";
const manifestFileName = "opencode.json";
const dirtyFileName = "opencode.dirty";

type JsonRecord = Record<string, unknown>;

interface OpenCodeManifestEntry {
  updated: number;
  directory: string;
  relativePath: string;
}

interface OpenCodeManifest {
  version: typeof manifestVersion;
  sessions: Record<string, OpenCodeManifestEntry>;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function encodeDirectorySegment(segment: string): string {
  const encoded = encodeURIComponent(segment).replaceAll("--", "%2D%2D");
  return encoded === "." || encoded === ".."
    ? encoded.replaceAll(".", "%2E")
    : encoded;
}

/** Maps an absolute session working directory to one safe directory name. */
export function mapOpenCodeDirectory(directory: string): string {
  return directory
    .replaceAll("\\", "/")
    .split("/")
    .map(encodeDirectorySegment)
    .join("--");
}

function sessionFileName(sessionId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) {
    throw new Error(`Invalid OpenCode session id: ${sessionId}`);
  }
  return `${sessionId}.json`;
}

function manifestEntry(session: OpenCodeSessionSummary): OpenCodeManifestEntry {
  return {
    updated: session.updated,
    directory: session.directory,
    relativePath: [
      "opencode",
      mapOpenCodeDirectory(session.directory),
      sessionFileName(session.id),
    ].join("/"),
  };
}

function absolutePath(hostRoot: string, relativePath: string): string {
  return join(hostRoot, ...relativePath.split("/"));
}

function validManifestEntry(
  sessionId: string,
  value: unknown,
): value is OpenCodeManifestEntry {
  if (!isRecord(value)) return false;
  const { updated, directory, relativePath } = value;
  if (
    typeof updated !== "number" ||
    !Number.isSafeInteger(updated) ||
    updated < 0 ||
    typeof directory !== "string" ||
    typeof relativePath !== "string"
  ) {
    return false;
  }

  try {
    return (
      manifestEntry({ id: sessionId, updated, directory }).relativePath ===
      relativePath
    );
  } catch {
    return false;
  }
}

async function readManifest(
  path: string,
): Promise<{ manifest: OpenCodeManifest; valid: boolean }> {
  const empty: OpenCodeManifest = {
    version: manifestVersion,
    sessions: {},
  };

  try {
    const value: unknown = JSON.parse(await readFile(path, "utf8"));
    if (
      !isRecord(value) ||
      value.version !== manifestVersion ||
      !isRecord(value.sessions)
    ) {
      return { manifest: empty, valid: false };
    }

    const sessions: Record<string, OpenCodeManifestEntry> = {};
    for (const [sessionId, entry] of Object.entries(value.sessions)) {
      if (!validManifestEntry(sessionId, entry)) {
        return { manifest: empty, valid: false };
      }
      sessions[sessionId] = entry;
    }
    return {
      manifest: { version: manifestVersion, sessions },
      valid: true,
    };
  } catch {
    return { manifest: empty, valid: false };
  }
}

async function writeAtomically(path: string, content: string): Promise<void> {
  const temporaryPath = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, content, { mode: 0o600 });
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

function sameEntry(
  left: OpenCodeManifestEntry | undefined,
  right: OpenCodeManifestEntry,
): boolean {
  return (
    left?.updated === right.updated &&
    left.directory === right.directory &&
    left.relativePath === right.relativePath
  );
}

async function exportSession(
  stagingRoot: string,
  client: OpenCodeClient,
  session: OpenCodeSessionSummary,
  entry: OpenCodeManifestEntry,
): Promise<void> {
  const path = absolutePath(stagingRoot, entry.relativePath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, await client.exportSession(session.id), {
    mode: 0o600,
  });
  const updatedAt = new Date(session.updated);
  await utimes(path, updatedAt, updatedAt);
}

async function reconcileExports(
  hostRoot: string,
  directory: string,
  expected: Set<string>,
): Promise<number> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return 0;
  }

  let removed = 0;
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      removed += await reconcileExports(hostRoot, path, expected);
      try {
        await rmdir(path);
      } catch {
        // The directory still contains an expected export.
      }
      continue;
    }

    const relativePath = relative(hostRoot, path).split(sep).join("/");
    if (!expected.has(relativePath)) {
      await rm(path, { force: true });
      removed++;
    }
  }
  return removed;
}

export type OpenCodeSyncStatus =
  | "synced"
  | "unchanged"
  | "empty"
  | "unavailable";

export interface OpenCodeSyncResult {
  status: OpenCodeSyncStatus;
  exported: number;
  removed: number;
  total: number;
}

export interface OpenCodeSyncOptions {
  hostRoot: string;
  client: OpenCodeClient;
}

export async function syncOpenCode(
  options: OpenCodeSyncOptions,
): Promise<OpenCodeSyncResult> {
  const { hostRoot, client } = options;
  let sessions: OpenCodeSessionSummary[];
  try {
    sessions = await client.listSessions();
  } catch (cause) {
    if (cause instanceof OpenCodeUnavailableError) {
      return { status: "unavailable", exported: 0, removed: 0, total: 0 };
    }
    throw cause;
  }

  const sessionsById = new Map<string, OpenCodeSessionSummary>();
  const nextManifest: OpenCodeManifest = {
    version: manifestVersion,
    sessions: {},
  };
  for (const session of sessions) {
    if (sessionsById.has(session.id)) {
      throw new Error(`OpenCode returned duplicate session id: ${session.id}`);
    }
    sessionsById.set(session.id, session);
    nextManifest.sessions[session.id] = manifestEntry(session);
  }

  const syncRoot = join(hostRoot, manifestDirectoryName);
  const manifestPath = join(syncRoot, manifestFileName);
  const dirtyPath = join(syncRoot, dirtyFileName);
  const { manifest, valid } = await readManifest(manifestPath);
  const dirty = await fileExists(dirtyPath);
  const changed: OpenCodeSessionSummary[] = [];

  for (const session of sessions) {
    const next = nextManifest.sessions[session.id];
    if (
      !next ||
      !sameEntry(manifest.sessions[session.id], next) ||
      !(await fileExists(absolutePath(hostRoot, next.relativePath)))
    ) {
      changed.push(session);
    }
  }

  const deleted = Object.keys(manifest.sessions).filter(
    (sessionId) => !sessionsById.has(sessionId),
  );
  if (valid && !dirty && changed.length === 0 && deleted.length === 0) {
    return {
      status: sessions.length === 0 ? "empty" : "unchanged",
      exported: 0,
      removed: 0,
      total: sessions.length,
    };
  }

  await mkdir(syncRoot, { recursive: true });
  const stagingRoot = join(
    syncRoot,
    `opencode-staging-${process.pid}-${crypto.randomUUID()}`,
  );

  try {
    for (const session of changed) {
      const entry = nextManifest.sessions[session.id];
      if (!entry) continue;
      await exportSession(stagingRoot, client, session, entry);
    }

    await writeFile(dirtyPath, "dirty\n", { mode: 0o600 });
    for (const session of changed) {
      const entry = nextManifest.sessions[session.id];
      if (!entry) continue;
      const stagedPath = absolutePath(stagingRoot, entry.relativePath);
      const destinationPath = absolutePath(hostRoot, entry.relativePath);
      await mkdir(dirname(destinationPath), { recursive: true });
      await rename(stagedPath, destinationPath);
    }

    const expected = new Set(
      Object.values(nextManifest.sessions).map((entry) => entry.relativePath),
    );
    const removed = await reconcileExports(
      hostRoot,
      join(hostRoot, "opencode"),
      expected,
    );
    await writeAtomically(
      manifestPath,
      `${JSON.stringify(nextManifest, null, 2)}\n`,
    );
    await rm(dirtyPath, { force: true });

    return {
      status:
        sessions.length === 0 && removed === 0 && changed.length === 0
          ? "empty"
          : "synced",
      exported: changed.length,
      removed,
      total: sessions.length,
    };
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}
