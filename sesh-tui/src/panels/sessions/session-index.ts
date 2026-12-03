import { inspectTrace, traceAdapterForPath } from "@/modules/ingest/adapters";
import { isTraceAgent, type TraceAgent } from "@/modules/traces/types";
import { colors, type Session } from "@/types";
import { decodeJson } from "@/utils/json";
import { FileFinder, type FileItem, type GrepMatch } from "@ff-labs/fff-bun";
import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { createMessageSearchPreview } from "./utils/search-highlight";
import { readFileUpTo, readLineAt } from "./utils/trace-line";

const FILE_PAGE_SIZE = 10_000;
const SEARCH_PAGE_SIZE = 100;
const MAX_MATCHES_PER_FILE = 5;
const SEARCH_EXCLUSIONS = "!sessions.jsonl";
const MAX_TRACE_SIZE = 2 * 1024 * 1024 * 1024;
const agentColors = {
  pi: colors.blue,
  claude: colors.purple,
  codex: colors.green,
  cursor: colors.blue,
  opencode: colors.blue,
} satisfies Record<TraceAgent, string>;

interface SessionIndexOptions {
  root: string;
  sourceName: (hostDirectory: string) => string;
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
      maxMatchesPerFile: MAX_MATCHES_PER_FILE,
      pageSize: SEARCH_PAGE_SIZE,
      smartCase: true,
      timeBudgetMs: 150,
    } as const;
    const sessionsByPath = new Map(
      allSessions.map((session) => [session.relativePath, session]),
    );
    const sessionsFromMatches = (items: GrepMatch[]): Session[] => {
      const matches = new Map<string, Session>();
      for (const item of items) {
        const session =
          sessionsByPath.get(item.relativePath) ?? this.sessionFromFile(item);
        if (!session || matches.has(session.relativePath)) continue;

        let preview = createMessageSearchPreview(
          inspectTrace(item.relativePath, item.lineContent, true).messages,
          item.lineContent,
          item.matchRanges,
          { query: search },
        );
        if (!preview && !this.isCompleteJson(item.lineContent)) {
          try {
            const path = join(this.options.root, item.relativePath);
            if (item.relativePath.endsWith(".json")) {
              const document = readFileUpTo(path);
              if (document) {
                preview = createMessageSearchPreview(
                  inspectTrace(item.relativePath, document, true).messages,
                  document,
                  item.matchRanges,
                  {
                    query: search,
                    rangeContent: item.lineContent,
                  },
                );
              }
            } else {
              const line = readLineAt(path, item.byteOffset);
              if (line) {
                preview = createMessageSearchPreview(
                  inspectTrace(item.relativePath, line, true).messages,
                  line,
                  item.matchRanges,
                  { query: search },
                );
              }
            }
          } catch {
            // The watcher can report a file immediately before rsync replaces it.
          }
        }
        if (!preview) continue;

        matches.set(session.relativePath, {
          ...session,
          searchMatch: {
            lineNumber: item.lineNumber,
            ...preview,
          },
        });
      }
      return [...matches.values()];
    };

    const indexedSearch = `${search} ${SEARCH_EXCLUSIONS}`;
    let result = this.finder.grep(indexedSearch, {
      ...grepOptions,
      mode: "plain",
    });
    if (!result.ok) throw new Error(result.error);

    let sessions = sessionsFromMatches(result.value.items);
    if (sessions.length === 0) {
      result = this.finder.grep(indexedSearch, {
        ...grepOptions,
        mode: "fuzzy",
      });
      if (!result.ok) throw new Error(result.error);
      sessions = sessionsFromMatches(result.value.items);
    }
    return sessions;
  }

  destroy(): void {
    this.finder.destroy();
  }

  private sessionFromFile(item: FileItem | GrepMatch): Session | undefined {
    if (!this.isTracePath(item.relativePath)) return undefined;
    const parts = this.relativeParts(item.relativePath);
    const hostDirectory = parts[0];
    const agent = parts[1];
    if (!hostDirectory || !agent || !isTraceAgent(agent)) return undefined;

    return {
      agent,
      color: agentColors[agent] ?? colors.foreground,
      title: this.titleFromPath(item.relativePath),
      source: this.options.sourceName(hostDirectory),
      age: this.ageFromTimestamp(item.modified),
      turns: "—",
      tracePath: `~/.sesh/${item.relativePath}`,
      relativePath: item.relativePath,
      updatedAt: item.modified * 1_000,
    };
  }

  private ageFromTimestamp(timestampSeconds: number): string {
    const minutes = Math.max(
      0,
      Math.floor((Date.now() - timestampSeconds * 1_000) / 60_000),
    );
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h`;
    return `${Math.floor(hours / 24)}d`;
  }

  private titleFromPath(relativePath: string): string {
    return basename(relativePath)
      .replace(/\.jsonl(?:\..*)?$/, "")
      .replace(/\.json$/, "");
  }

  private relativeParts(relativePath: string): string[] {
    return relativePath.replaceAll("\\", "/").split("/").filter(Boolean);
  }

  private isCompleteJson(content: string): boolean {
    return decodeJson(content) !== undefined;
  }

  private isTracePath(relativePath: string): boolean {
    const parts = this.relativeParts(relativePath);
    const agent = parts[1];
    return (
      !parts.includes(".rsync-partial") &&
      !(agent === "opencode" && parts.at(-1) === "updatedat.json") &&
      traceAdapterForPath(relativePath) !== undefined &&
      (/\.jsonl(?:\..*)?$/.test(relativePath) || relativePath.endsWith(".json"))
    );
  }
}
