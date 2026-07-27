import { Traces } from "@/modules/traces/traces";
import type { TraceSyncResult } from "@/modules/traces/types";
import { useHosts } from "@/panels/hosts/context/hosts";
import { hostKey, type Host } from "@/types";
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
  let localSyncStarted = false;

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
      .catch((error: unknown) => {
        setErrors((currentErrors) => ({
          ...currentErrors,
          [key]: error instanceof Error ? error.message : String(error),
        }));
        throw error;
      })
      .finally(() => {
        inFlight.delete(key);
        setSyncingHostKeys((keys) => keys.filter((value) => value !== key));
      });
    inFlight.set(key, sync);
    return sync;
  };

  const store: TraceSyncStore = {
    isSyncing: () => syncingHostKeys().length > 0,
    errors,
    syncHost,
    async syncConnectedHosts() {
      await Promise.allSettled(hosts.connectedHosts().map(syncHost));
    },
  };

  createEffect(() => {
    const localHost = hosts.hosts().find((host) => host.kind === "local");
    if (!localHost || localSyncStarted) return;
    localSyncStarted = true;
    void syncHost(localHost).catch(() => {});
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
