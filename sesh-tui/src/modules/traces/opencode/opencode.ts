import {
  type IOpencode,
  OpencodeUnavailableError,
  type OpencodeSessionSummary,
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

interface OpencodeManifestEntry {
  updated: number;
  directory: string;
  relativePath: string;
}

interface OpencodeManifest {
  version: typeof manifestVersion;
  sessions: Record<string, OpencodeManifestEntry>;
}

interface CurrentSyncState {
  manifest: OpencodeManifest;
  manifestValid: boolean;
  dirty: boolean;
}

interface SyncPlan {
  manifest: OpencodeManifest;
  changed: OpencodeSessionSummary[];
  deleted: string[];
}

export interface OpencodeSyncResult {
  status: "synced" | "unchanged" | "empty" | "unavailable";
  exported: number;
  removed: number;
  total: number;
}

export interface IOpencodeSync {
  sync(): Promise<OpencodeSyncResult>;
}

export class OpencodeSync implements IOpencodeSync {
  private readonly hostRoot: string;
  private readonly client: IOpencode;
  private readonly syncRoot: string;
  private readonly manifestPath: string;
  private readonly dirtyPath: string;

  constructor(options: { hostRoot: string; client: IOpencode }) {
    this.hostRoot = options.hostRoot;
    this.client = options.client;
    this.syncRoot = join(this.hostRoot, manifestDirectoryName);
    this.manifestPath = join(this.syncRoot, manifestFileName);
    this.dirtyPath = join(this.syncRoot, dirtyFileName);
  }

  async sync(): Promise<OpencodeSyncResult> {
    const sessions = await this.loadSessions();
    if (!sessions) {
      return { status: "unavailable", exported: 0, removed: 0, total: 0 };
    }

    const manifest = this.buildManifest(sessions);
    const current = await this.readCurrentState();
    const plan = await this.buildPlan(sessions, manifest, current.manifest);

    if (
      current.manifestValid &&
      !current.dirty &&
      plan.changed.length === 0 &&
      plan.deleted.length === 0
    ) {
      return {
        status: sessions.length === 0 ? "empty" : "unchanged",
        exported: 0,
        removed: 0,
        total: sessions.length,
      };
    }

    const removed = await this.applyPlan(plan);
    return {
      status:
        sessions.length === 0 && removed === 0 && plan.changed.length === 0
          ? "empty"
          : "synced",
      exported: plan.changed.length,
      removed,
      total: sessions.length,
    };
  }

  private async loadSessions(): Promise<OpencodeSessionSummary[] | null> {
    try {
      return await this.client.listSessions();
    } catch (cause) {
      if (cause instanceof OpencodeUnavailableError) return null;
      throw cause;
    }
  }

  private buildManifest(sessions: OpencodeSessionSummary[]): OpencodeManifest {
    const seen = new Set<string>();
    const entries: [string, OpencodeManifestEntry][] = [];

    for (const session of sessions) {
      if (seen.has(session.id)) {
        throw new Error(
          `OpenCode returned duplicate session id: ${session.id}`,
        );
      }
      seen.add(session.id);
      entries.push([session.id, this.createManifestEntry(session)]);
    }

    return {
      version: manifestVersion,
      sessions: Object.fromEntries(entries),
    };
  }

  private async readCurrentState(): Promise<CurrentSyncState> {
    const [{ manifest, valid }, dirty] = await Promise.all([
      this.readManifest(),
      this.fileExists(this.dirtyPath),
    ]);
    return { manifest, manifestValid: valid, dirty };
  }

  private async buildPlan(
    sessions: OpencodeSessionSummary[],
    manifest: OpencodeManifest,
    currentManifest: OpencodeManifest,
  ): Promise<SyncPlan> {
    const changed: OpencodeSessionSummary[] = [];

    for (const session of sessions) {
      const next = manifest.sessions[session.id];
      if (
        !next ||
        !this.sameEntry(currentManifest.sessions[session.id], next) ||
        !(await this.fileExists(this.absolutePath(next.relativePath)))
      ) {
        changed.push(session);
      }
    }

    const deleted = Object.keys(currentManifest.sessions).filter(
      (sessionId) => !Object.hasOwn(manifest.sessions, sessionId),
    );
    return { manifest, changed, deleted };
  }

  private async applyPlan(plan: SyncPlan): Promise<number> {
    await mkdir(this.syncRoot, { recursive: true });
    const stagingRoot = join(
      this.syncRoot,
      `opencode-staging-${process.pid}-${crypto.randomUUID()}`,
    );

    try {
      await this.stageExports(stagingRoot, plan);
      await writeFile(this.dirtyPath, "dirty\n", { mode: 0o600 });
      await this.promoteExports(stagingRoot, plan);

      const expected = new Set(
        Object.values(plan.manifest.sessions).map(
          (entry) => entry.relativePath,
        ),
      );
      const removed = await this.reconcileExports(
        join(this.hostRoot, "opencode"),
        expected,
      );
      await this.writeAtomically(
        this.manifestPath,
        `${JSON.stringify(plan.manifest, null, 2)}\n`,
      );
      await rm(this.dirtyPath, { force: true });
      return removed;
    } finally {
      await rm(stagingRoot, { recursive: true, force: true });
    }
  }

  private createManifestEntry(
    session: OpencodeSessionSummary,
  ): OpencodeManifestEntry {
    return {
      updated: session.updated,
      directory: session.directory,
      relativePath: [
        "opencode",
        this.mapDirectory(session.directory),
        this.sessionFileName(session.id),
      ].join("/"),
    };
  }

  private async readManifest(): Promise<{
    manifest: OpencodeManifest;
    valid: boolean;
  }> {
    const empty: OpencodeManifest = {
      version: manifestVersion,
      sessions: {},
    };

    try {
      const value: unknown = JSON.parse(
        await readFile(this.manifestPath, "utf8"),
      );
      if (
        !this.isRecord(value) ||
        value.version !== manifestVersion ||
        !this.isRecord(value.sessions)
      ) {
        return { manifest: empty, valid: false };
      }

      const entries: [string, OpencodeManifestEntry][] = [];
      for (const [sessionId, entry] of Object.entries(value.sessions)) {
        if (!this.validManifestEntry(sessionId, entry)) {
          return { manifest: empty, valid: false };
        }
        entries.push([sessionId, entry]);
      }
      return {
        manifest: {
          version: manifestVersion,
          sessions: Object.fromEntries(entries),
        },
        valid: true,
      };
    } catch {
      return { manifest: empty, valid: false };
    }
  }

  private validManifestEntry(
    sessionId: string,
    value: unknown,
  ): value is OpencodeManifestEntry {
    if (!this.isRecord(value)) return false;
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
        this.createManifestEntry({ id: sessionId, updated, directory })
          .relativePath === relativePath
      );
    } catch {
      return false;
    }
  }

  private async stageExports(
    stagingRoot: string,
    plan: SyncPlan,
  ): Promise<void> {
    for (const session of plan.changed) {
      const entry = plan.manifest.sessions[session.id];
      if (entry) await this.exportSession(stagingRoot, session, entry);
    }
  }

  private async exportSession(
    stagingRoot: string,
    session: OpencodeSessionSummary,
    entry: OpencodeManifestEntry,
  ): Promise<void> {
    const path = this.absolutePath(entry.relativePath, stagingRoot);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, await this.client.exportSession(session.id), {
      mode: 0o600,
    });
    const updatedAt = new Date(session.updated);
    await utimes(path, updatedAt, updatedAt);
  }

  private async promoteExports(
    stagingRoot: string,
    plan: SyncPlan,
  ): Promise<void> {
    for (const session of plan.changed) {
      const entry = plan.manifest.sessions[session.id];
      if (!entry) continue;
      const stagedPath = this.absolutePath(entry.relativePath, stagingRoot);
      const destinationPath = this.absolutePath(entry.relativePath);
      await mkdir(dirname(destinationPath), { recursive: true });
      await rename(stagedPath, destinationPath);
    }
  }

  private async reconcileExports(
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
        removed += await this.reconcileExports(path, expected);
        try {
          await rmdir(path);
        } catch {
          // The directory still contains an expected export.
        }
        continue;
      }

      const relativePath = relative(this.hostRoot, path).split(sep).join("/");
      if (!expected.has(relativePath)) {
        await rm(path, { force: true });
        removed++;
      }
    }
    return removed;
  }

  private async writeAtomically(path: string, content: string): Promise<void> {
    const temporaryPath = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await writeFile(temporaryPath, content, { mode: 0o600 });
      await rename(temporaryPath, path);
    } finally {
      await rm(temporaryPath, { force: true });
    }
  }

  private mapDirectory(directory: string): string {
    return directory
      .replaceAll("\\", "/")
      .split("/")
      .map((segment) => this.encodeDirectorySegment(segment))
      .join("--");
  }

  private encodeDirectorySegment(segment: string): string {
    const encoded = encodeURIComponent(segment).replaceAll("--", "%2D%2D");
    return encoded === "." || encoded === ".."
      ? encoded.replaceAll(".", "%2E")
      : encoded;
  }

  private sessionFileName(sessionId: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) {
      throw new Error(`Invalid OpenCode session id: ${sessionId}`);
    }
    return `${sessionId}.json`;
  }

  private absolutePath(relativePath: string, root = this.hostRoot): string {
    return join(root, ...relativePath.split("/"));
  }

  private async fileExists(path: string): Promise<boolean> {
    try {
      return (await stat(path)).isFile();
    } catch {
      return false;
    }
  }

  private sameEntry(
    left: OpencodeManifestEntry | undefined,
    right: OpencodeManifestEntry,
  ): boolean {
    return (
      left?.updated === right.updated &&
      left.directory === right.directory &&
      left.relativePath === right.relativePath
    );
  }

  private isRecord(value: unknown): value is JsonRecord {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
}
