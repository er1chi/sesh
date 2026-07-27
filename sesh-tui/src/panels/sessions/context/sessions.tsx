import { useHosts } from "@/panels/hosts/context/hosts";
import { useTraceSync } from "@/shared/context/trace-sync";
import { colors, type Session } from "@/types";
import { titleFromTracePrefix } from "../utils/session-title";
import {
  FileFinder,
  type FileItem,
  type GrepMatch,
} from "@ff-labs/fff-bun";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import {
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  untrack,
  useContext,
  type Accessor,
  type ParentProps,
  type Setter,
} from "solid-js";

const FILE_PAGE_SIZE = 10_000;
const SEARCH_PAGE_SIZE = 2_000;
const MAX_TRACE_SIZE = 2 * 1024 * 1024 * 1024;
const MAX_TITLE_PREFIX_SIZE = 512 * 1024;
const supportedAgents = new Set(["pi", "claude", "codex", "cursor", "gemini"]);
const agentColors: Record<string, string> = {
  pi: colors.blue,
  claude: colors.purple,
  codex: colors.green,
  cursor: colors.blue,
  gemini: colors.yellow,
};

interface SessionsStore {
  sessions: Accessor<Session[]>;
  query: Accessor<string>;
  setQuery: Setter<string>;
  isLoading: Accessor<boolean>;
  error: Accessor<string | undefined>;
  titleFor: (session: Session) => string;
  loadTitles: (sessions: Session[]) => void;
}

const SessionsContext = createContext<SessionsStore>();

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

export function SessionsProvider(props: ParentProps) {
  const hosts = useHosts();
  const traceSync = useTraceSync();
  const mirrorRoot = join(homedir(), ".sesh", "traces");
  const [sessions, setSessions] = createSignal<Session[]>([]);
  const [allSessions, setAllSessions] = createSignal<Session[]>([]);
  const [query, setQuery] = createSignal("");
  const [isLoading, setIsLoading] = createSignal(true);
  const [error, setError] = createSignal<string>();
  const [titles, setTitles] = createSignal<
    Record<string, { updatedAt: number; title: string }>
  >({});
  const pendingTitles = new Set<string>();
  let finder: FileFinder | undefined;
  let stopWatching: (() => void) | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let requestGeneration = 0;

  const sourceName = (hostDirectory: string): string => {
    if (hostDirectory === "local") {
      return hosts.hosts().find((host) => host.kind === "local")?.name ?? "local";
    }
    const decoded = decodeURIComponent(hostDirectory);
    return hosts.hosts().find((host) => host.name === decoded)?.name ?? decoded;
  };

  const titleFor = (session: Session): string => {
    const cached = titles()[session.relativePath];
    return cached?.updatedAt === session.updatedAt
      ? cached.title
      : session.title;
  };

  const loadTitle = async (session: Session) => {
    const pendingKey = `${session.relativePath}:${session.updatedAt}`;
    const cached = untrack(titles)[session.relativePath];
    if (cached?.updatedAt === session.updatedAt || pendingTitles.has(pendingKey)) {
      return;
    }

    pendingTitles.add(pendingKey);
    let title = session.title;
    try {
      const file = Bun.file(join(mirrorRoot, session.relativePath));
      const size = Math.min(file.size, MAX_TITLE_PREFIX_SIZE);
      const content = await file.slice(0, size).text();
      title =
        titleFromTracePrefix(
          content,
          session.relativePath.endsWith(".json") && file.size <= size,
        ) ?? title;
    } catch {
      // The watcher can report a file immediately before rsync replaces it.
    } finally {
      pendingTitles.delete(pendingKey);
    }

    setTitles((current) => ({
      ...current,
      [session.relativePath]: { updatedAt: session.updatedAt, title },
    }));
  };

  const loadTitles = (visibleSessions: Session[]) => {
    for (const session of visibleSessions) void loadTitle(session);
  };

  const sessionFromFile = (item: FileItem | GrepMatch): Session | undefined => {
    if (!isTracePath(item.relativePath)) return undefined;
    const parts = relativeParts(item.relativePath);
    const hostDirectory = parts[0];
    const agent = parts[1];
    if (!hostDirectory || !agent) return undefined;

    return {
      agent,
      color: agentColors[agent] ?? colors.foreground,
      title: titleFromPath(item.relativePath),
      source: sourceName(hostDirectory),
      age: ageFromTimestamp(item.modified),
      turns: "—",
      path: `~/.sesh/traces/${item.relativePath}`,
      relativePath: item.relativePath,
      updatedAt: item.modified * 1_000,
    };
  };

  const listAllSessions = async (): Promise<Session[]> => {
    if (!finder) return [];
    const files: FileItem[] = [];
    let pageIndex = 0;
    let total = Number.POSITIVE_INFINITY;

    while (files.length < total) {
      const result = finder.fileSearch("", {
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
      .map(sessionFromFile)
      .filter((session): session is Session => Boolean(session))
      .sort((left, right) => right.updatedAt - left.updatedAt);
  };

  const searchSessions = (search: string): Session[] => {
    if (!finder) return [];
    const options = {
      maxFileSize: MAX_TRACE_SIZE,
      maxMatchesPerFile: 1,
      pageSize: SEARCH_PAGE_SIZE,
      smartCase: true,
      timeBudgetMs: 150,
    } as const;
    let result = finder.grep(search, { ...options, mode: "plain" });
    if (result.ok && result.value.items.length === 0) {
      result = finder.grep(search, { ...options, mode: "fuzzy" });
    }
    if (!result.ok) throw new Error(result.error);

    const sessionsByPath = new Map(
      allSessions().map((session) => [session.relativePath, session]),
    );
    const matches = new Map<string, Session>();
    for (const item of result.value.items) {
      const session =
        sessionsByPath.get(item.relativePath) ?? sessionFromFile(item);
      if (session) matches.set(session.relativePath, session);
    }
    return [...matches.values()];
  };

  const runQuery = async () => {
    if (!finder) return;
    const generation = ++requestGeneration;
    setIsLoading(true);
    setError(undefined);

    try {
      const search = query().trim();
      if (!search) {
        const nextSessions = await listAllSessions();
        if (generation !== requestGeneration) return;
        setAllSessions(nextSessions);
        setSessions(nextSessions);
      } else {
        const nextSessions = searchSessions(search);
        if (generation !== requestGeneration) return;
        setSessions(nextSessions);
      }
    } catch (cause) {
      if (generation !== requestGeneration) return;
      setError(cause instanceof Error ? cause.message : String(cause));
      setSessions([]);
    } finally {
      if (generation === requestGeneration) setIsLoading(false);
    }
  };

  const scheduleQuery = () => {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void runQuery(), 100);
  };

  const rescan = async () => {
    if (!finder) return;
    const result = finder.scanFiles();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await finder.waitForScan(60_000);
    scheduleQuery();
  };

  onMount(() => {
    void (async () => {
      await mkdir(mirrorRoot, { recursive: true });
      const created = FileFinder.create({
        basePath: mirrorRoot,
        aiMode: true,
      });
      if (!created.ok) {
        setError(created.error);
        setIsLoading(false);
        return;
      }

      finder = created.value;
      const watched = finder.watch(() => scheduleQuery());
      if (watched.ok) stopWatching = watched.value;
      await finder.waitForScan(60_000);
      await runQuery();
    })();
  });

  createEffect(() => {
    const revision = traceSync.revision();
    if (revision > 0) void rescan();
  });

  createEffect(() => {
    query();
    if (finder) scheduleQuery();
  });

  onCleanup(() => {
    if (refreshTimer) clearTimeout(refreshTimer);
    stopWatching?.();
    finder?.destroy();
  });

  return (
    <SessionsContext.Provider
      value={{
        sessions,
        query,
        setQuery,
        isLoading,
        error,
        titleFor,
        loadTitles,
      }}
    >
      {props.children}
    </SessionsContext.Provider>
  );
}

export function useSessions(): SessionsStore {
  const store = useContext(SessionsContext);
  if (!store) {
    throw new Error("useSessions must be used within a SessionsProvider");
  }
  return store;
}
