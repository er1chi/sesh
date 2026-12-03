import { errorMessage } from "@/shared/errors";
import { Traces } from "@/modules/traces/traces";
import type { TraceSyncResult } from "@/modules/traces/types";
import { useHosts } from "@/panels/hosts/context/hosts";
import { hostKey, type Host } from "@/types";
import { toast } from "@tuiparts/toast/solid";
import {
  createContext,
  createEffect,
  createSignal,
  useContext,
  type Accessor,
  type ParentProps,
} from "solid-js";

interface TraceSyncStore {
  isSyncing: Accessor<boolean>;
  revision: Accessor<number>;
  errors: Accessor<Record<string, string>>;
  syncHost: (host: Host) => Promise<TraceSyncResult>;
  syncConnectedHosts: () => Promise<void>;
}

const TraceSyncContext = createContext<TraceSyncStore>();

export function TraceSyncProvider(props: ParentProps) {
  const hosts = useHosts();
  const traces = new Traces();
  const inFlight = new Map<string, Promise<TraceSyncResult>>();
  const [syncingHostKeys, setSyncingHostKeys] = createSignal<string[]>([]);
  const [errors, setErrors] = createSignal<Record<string, string>>({});
  const [revision, setRevision] = createSignal(0);
  const autoSyncStarted = new Set<string>();

  const syncHost = (host: Host): Promise<TraceSyncResult> => {
    const key = hostKey(host);
    const current = inFlight.get(key);
    if (current) return current;

    setSyncingHostKeys((keys) => [...keys, key]);
    setErrors((currentErrors) => {
      const next = { ...currentErrors };
      delete next[key];
      return next;
    });

    const sync = traces
      .syncHost(host, hosts.connectionFor(host))
      .then((result) => {
        setRevision((value) => value + 1);
        return result;
      })
      .catch((cause: unknown) => {
        setErrors((currentErrors) => ({
          ...currentErrors,
          [key]: errorMessage(
            cause,
            `Could not ingest sessions from ${host.name}.`,
          ),
        }));
        throw cause;
      })
      .finally(() => {
        inFlight.delete(key);
        setSyncingHostKeys((keys) => keys.filter((value) => value !== key));
      });
    inFlight.set(key, sync);
    toast.promise(sync, {
      loading: `Syncing sessions from ${host.name}...`,
      success: {
        message: "Sync complete",
        description: `Ingested sessions from ${host.name}.`,
      },
      error: (cause) =>
        errorMessage(cause, `Could not ingest sessions from ${host.name}.`),
    });
    return sync;
  };

  const store: TraceSyncStore = {
    isSyncing: () => syncingHostKeys().length > 0,
    revision,
    errors,
    syncHost,
    async syncConnectedHosts() {
      await Promise.allSettled(hosts.connectedHosts().map(syncHost));
    },
  };

  createEffect(() => {
    const connectedHosts = hosts.connectedHosts();
    const connectedHostKeys = new Set(connectedHosts.map(hostKey));

    for (const key of autoSyncStarted) {
      if (!connectedHostKeys.has(key)) autoSyncStarted.delete(key);
    }
    for (const host of connectedHosts) {
      const key = hostKey(host);
      if (autoSyncStarted.has(key)) continue;
      autoSyncStarted.add(key);
      void syncHost(host).catch(() => {});
    }
  });

  return (
    <TraceSyncContext.Provider value={store}>
      {props.children}
    </TraceSyncContext.Provider>
  );
}

export function useTraceSync(): TraceSyncStore {
  const store = useContext(TraceSyncContext);
  if (!store) {
    throw new Error("useTraceSync must be used within a TraceSyncProvider");
  }
  return store;
}
