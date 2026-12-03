import { errorMessage, notifyError } from "@/shared/errors";
import { inspectTrace } from "@/modules/ingest/adapters";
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
import {
  discoverAvailableAgents,
  hostDirectoryFromRelativePath,
} from "../utils/available-agents";

const MAX_TITLE_PREFIX_SIZE = 512 * 1024;

interface SessionsStore {
  sessions: Accessor<Session[]>;
  query: Accessor<string>;
  setQuery: Setter<string>;
  isLoading: Accessor<boolean>;
  error: Accessor<string | undefined>;
  titleFor: (session: Session) => string;
  workingDirectoryFor: (session: Session) => string | undefined;
  availableAgentsFor: (session: Session) => string[];
  loadAvailableAgents: (session: Session) => void;
  loadMetadata: (sessions: Session[]) => void;
}

const SessionsContext = createContext<SessionsStore>();

export function SessionsProvider(props: ParentProps) {
  const hosts = useHosts();
  const traceSync = useTraceSync();
  const mirrorRoot = join(homedir(), ".sesh");
  const [sessions, setSessions] = createSignal<Session[]>([]);
  const [allSessions, setAllSessions] = createSignal<Session[]>([]);
  const [query, setQuery] = createSignal("");
  const [isLoading, setIsLoading] = createSignal(true);
  const [error, setError] = createSignal<string>();
  const [availableAgentsByHost, setAvailableAgentsByHost] = createSignal<
    Record<string, string[]>
  >({});
  const [metadata, setMetadata] = createSignal<
    Record<
      string,
      { updatedAt: number; title: string; workingDirectory?: string }
    >
  >({});
  const pendingAgentHosts = new Set<string>();
  const pendingMetadata = new Set<string>();
  let index: SessionIndex | undefined;
  let stopWatching: (() => void) | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let requestGeneration = 0;

  const sourceName = (hostDirectory: string): string => {
    if (hostDirectory === "local") {
      return (
        hosts.hosts().find((host) => host.kind === "local")?.name ?? "local"
      );
    }
    const decoded = decodeURIComponent(hostDirectory);
    return hosts.hosts().find((host) => host.name === decoded)?.name ?? decoded;
  };

  const metadataFor = (session: Session) => {
    const cached = metadata()[session.relativePath];
    return cached?.updatedAt === session.updatedAt ? cached : undefined;
  };

  const titleFor = (session: Session): string =>
    metadataFor(session)?.title ?? session.title;

  const workingDirectoryFor = (session: Session): string | undefined =>
    metadataFor(session)?.workingDirectory;

  const availableAgentsFor = (session: Session): string[] => {
    const hostDirectory = hostDirectoryFromRelativePath(session.relativePath);
    if (!hostDirectory) return [session.agent];
    return availableAgentsByHost()[hostDirectory] ?? [session.agent];
  };

  const loadAvailableAgents = (session: Session) => {
    const hostDirectory = hostDirectoryFromRelativePath(session.relativePath);
    if (!hostDirectory || pendingAgentHosts.has(hostDirectory)) return;

    pendingAgentHosts.add(hostDirectory);
    void discoverAvailableAgents(mirrorRoot, hostDirectory)
      .then((agents) => {
        setAvailableAgentsByHost((current) => ({
          ...current,
          [hostDirectory]: agents,
        }));
      })
      .catch(() => {
        // Keep the session's original agent as the fallback if discovery fails.
      })
      .finally(() => pendingAgentHosts.delete(hostDirectory));
  };

  const loadSessionMetadata = async (session: Session) => {
    const pendingKey = `${session.relativePath}:${session.updatedAt}`;
    const cached = untrack(metadata)[session.relativePath];
    if (
      cached?.updatedAt === session.updatedAt ||
      pendingMetadata.has(pendingKey)
    ) {
      return;
    }

    pendingMetadata.add(pendingKey);
    let title = session.title;
    let workingDirectory: string | undefined;
    try {
      const file = Bun.file(join(mirrorRoot, session.relativePath));
      const size = Math.min(file.size, MAX_TITLE_PREFIX_SIZE);
      const content = await file.slice(0, size).text();
      const extracted = inspectTrace(
        session.relativePath,
        content,
        session.relativePath.endsWith(".json") && file.size <= size,
      );
      title = extracted.title ?? title;
      workingDirectory = extracted.workingDirectory;
    } catch {
      // The watcher can report a file immediately before rsync replaces it.
    } finally {
      pendingMetadata.delete(pendingKey);
    }

    setMetadata((current) => ({
      ...current,
      [session.relativePath]: {
        updatedAt: session.updatedAt,
        title,
        workingDirectory,
      },
    }));
  };

  const loadMetadata = (visibleSessions: Session[]) => {
    for (const session of visibleSessions) void loadSessionMetadata(session);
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
      const message = errorMessage(cause, "Could not search sessions.");
      setError(message);
      notifyError(message);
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
      const message = errorMessage(cause, "Could not refresh sessions.");
      setError(message);
      notifyError(message);
    }
  };

  onMount(() => {
    void (async () => {
      try {
        index = await SessionIndex.create({ root: mirrorRoot, sourceName });
        stopWatching = index.watch(scheduleQuery);
        await runQuery();
      } catch (cause) {
        const message = errorMessage(cause, "Could not load sessions.");
        setError(message);
        notifyError(message);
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
    if (index) void runQuery();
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
        workingDirectoryFor,
        availableAgentsFor,
        loadAvailableAgents,
        loadMetadata,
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
