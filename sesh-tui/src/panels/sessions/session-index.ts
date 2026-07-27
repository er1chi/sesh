import { colors, type Session } from "@/types";
import {
  FileFinder,
  type FileItem,
  type GrepMatch,
} from "@ff-labs/fff-bun";
import { mkdir } from "node:fs/promises";
import { basename } from "node:path";

const FILE_PAGE_SIZE = 10_000;
const SEARCH_PAGE_SIZE = 2_000;
const MAX_TRACE_SIZE = 2 * 1024 * 1024 * 1024;
const supportedAgents = new Set(["pi", "claude", "codex", "cursor", "gemini"]);
const agentColors: Record<string, string> = {
  pi: colors.blue,
  claude: colors.purple,
  codex: colors.green,
  cursor: colors.blue,
  gemini: colors.yellow,
};

interface SessionIndexOptions {
  root: string;
  sourceName: (hostDirectory: string) => string;
}

function ageFromTimestamp(timestampSeconds: number): string {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - timestampSeconds * 1_000) / 60_000),
  );
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function titleFromPath(relativePath: string): string {
  return basename(relativePath)
    .replace(/\.jsonl(?:\..*)?$/, "")
    .replace(/\.json$/, "");
}

function relativeParts(relativePath: string): string[] {
  return relativePath.replaceAll("\\", "/").split("/").filter(Boolean);
}

function isTracePath(relativePath: string): boolean {
  const parts = relativeParts(relativePath);
  const agent = parts[1];
  return (
    !parts.includes(".rsync-partial") &&
    agent !== undefined &&
    supportedAgents.has(agent) &&
    (/\.jsonl(?:\..*)?$/.test(relativePath) || relativePath.endsWith(".json"))
  );
}

export class SessionIndex {
  private constructor(
    private readonly finder: FileFinder,
    private readonly options: SessionIndexOptions,
  ) {}

  static async create(options: SessionIndexOptions): Promise<SessionIndex> {
    await mkdir(options.root, { recursive: true });
    const created = FileFinder.create({ basePath: options.root, aiMode: true });
    if (!created.ok) throw new Error(created.error);

    const index = new SessionIndex(created.value, options);
    await created.value.waitForScan(60_000);
    return index;
  }

  watch(callback: () => void): (() => void) | undefined {
    const watched = this.finder.watch(callback);
    return watched.ok ? watched.value : undefined;
  }

  async rescan(): Promise<void> {
    const result = this.finder.scanFiles();
    if (!result.ok) throw new Error(result.error);
    await this.finder.waitForScan(60_000);
  }

  async list(): Promise<Session[]> {
    const files: FileItem[] = [];
    let pageIndex = 0;
    let total = Number.POSITIVE_INFINITY;

    while (files.length < total) {
      const result = this.finder.fileSearch("", {
        pageIndex,
        pageSize: FILE_PAGE_SIZE,
      });
      if (!result.ok) throw new Error(result.error);
      files.push(...result.value.items);
      total = result.value.totalMatched;
      if (result.value.items.length === 0) break;
      pageIndex += result.value.items.length;
      await Promise.resolve();
    }

    return files
      .map((item) => this.sessionFromFile(item))
      .filter((session): session is Session => Boolean(session))
      .sort((left, right) => right.updatedAt - left.updatedAt);
  }

  search(search: string, allSessions: Session[]): Session[] {
    const grepOptions = {
      maxFileSize: MAX_TRACE_SIZE,
      maxMatchesPerFile: 1,
      pageSize: SEARCH_PAGE_SIZE,
      smartCase: true,
      timeBudgetMs: 150,
    } as const;
    let result = this.finder.grep(search, {
      ...grepOptions,
      mode: "plain",
    });
    if (result.ok && result.value.items.length === 0) {
      result = this.finder.grep(search, {
        ...grepOptions,
        mode: "fuzzy",
      });
    }
    if (!result.ok) throw new Error(result.error);

    const sessionsByPath = new Map(
      allSessions.map((session) => [session.relativePath, session]),
    );
    const matches = new Map<string, Session>();
    for (const item of result.value.items) {
      const session =
        sessionsByPath.get(item.relativePath) ?? this.sessionFromFile(item);
      if (session) matches.set(session.relativePath, session);
    }
    return [...matches.values()];
  }

  destroy(): void {
    this.finder.destroy();
  }

  private sessionFromFile(item: FileItem | GrepMatch): Session | undefined {
    if (!isTracePath(item.relativePath)) return undefined;
    const parts = relativeParts(item.relativePath);
    const hostDirectory = parts[0];
    const agent = parts[1];
    if (!hostDirectory || !agent) return undefined;

    return {
      agent,
      color: agentColors[agent] ?? colors.foreground,
      title: titleFromPath(item.relativePath),
      source: this.options.sourceName(hostDirectory),
      age: ageFromTimestamp(item.modified),
      turns: "—",
      path: `~/.sesh/traces/${item.relativePath}`,
      relativePath: item.relativePath,
      updatedAt: item.modified * 1_000,
    };
  }
}
