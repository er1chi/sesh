import { useHosts } from "@/panels/hosts/context/hosts";
import { useTraceSync } from "@/shared/context/trace-sync";
import type { Session } from "@/types";
import { homedir } from "node:os";
import { join } from "node:path";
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
import { SessionIndex } from "../session-index";
import { titleFromTracePrefix } from "../utils/session-title";

const MAX_TITLE_PREFIX_SIZE = 512 * 1024;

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
  let index: SessionIndex | undefined;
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

  const runQuery = async () => {
    if (!index) return;
    const generation = ++requestGeneration;
    setIsLoading(true);
    setError(undefined);

    try {
      const search = query().trim();
      if (!search) {
        const nextSessions = await index.list();
        if (generation !== requestGeneration) return;
        setAllSessions(nextSessions);
        setSessions(nextSessions);
      } else {
        const nextSessions = index.search(search, allSessions());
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
    if (!index) return;
    try {
      await index.rescan();
      scheduleQuery();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  onMount(() => {
    void (async () => {
      try {
        index = await SessionIndex.create({ root: mirrorRoot, sourceName });
        stopWatching = index.watch(scheduleQuery);
        await runQuery();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setIsLoading(false);
      }
    })();
  });

  createEffect(() => {
    const revision = traceSync.revision();
    if (revision > 0) void rescan();
  });

  createEffect(() => {
    query();
    if (index) scheduleQuery();
  });

  onCleanup(() => {
    if (refreshTimer) clearTimeout(refreshTimer);
    stopWatching?.();
    index?.destroy();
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
