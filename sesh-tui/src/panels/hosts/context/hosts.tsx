import { testSshConnection } from "@/modules/traces/traces";
import { hostKey, type Host } from "@/types";
import {
  createContext,
  createMemo,
  createSignal,
  onMount,
  useContext,
  type Accessor,
  type ParentProps,
} from "solid-js";
import { discoverHosts } from "../discover-hosts";

interface HostConnection {
  passphrase?: string;
}

interface HostsStore {
  hosts: Accessor<Host[]>;
  connectedHosts: Accessor<Host[]>;
  isConnected: (host: Host) => boolean;
  connectionFor: (host: Host) => HostConnection | undefined;
  connect: (host: Host, passphrase?: string) => Promise<void>;
}

const HostsContext = createContext<HostsStore>();

export function HostsProvider(props: ParentProps) {
  const [hosts, setHosts] = createSignal<Host[]>([]);
  const [connections, setConnections] = createSignal<
    Record<string, HostConnection>
  >({});
  const isConnected = (host: Host) =>
    host.kind === "local" || connections()[hostKey(host)] !== undefined;
  const connectedHosts = createMemo(() => hosts().filter(isConnected));

  onMount(() => {
    void discoverHosts().then(setHosts);
  });

  const store: HostsStore = {
    hosts,
    connectedHosts,
    isConnected,
    connectionFor: (host) =>
      host.kind === "local" ? {} : connections()[hostKey(host)],
    async connect(host, passphrase) {
      await testSshConnection(host, passphrase);
      setConnections((current) => ({
        ...current,
        [hostKey(host)]: { passphrase: passphrase || undefined },
      }));
    },
  };

  return (
    <HostsContext.Provider value={store}>
      {props.children}
    </HostsContext.Provider>
  );
}

export function useHosts(): HostsStore {
  const store = useContext(HostsContext);
  if (!store) throw new Error("useHosts must be used within a HostsProvider");
  return store;
}
