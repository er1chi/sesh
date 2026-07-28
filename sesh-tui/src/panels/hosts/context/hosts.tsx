import { SshConfig } from "@/modules/ssh/ssh-config/ssh-config";
import { testSshConnection } from "@/modules/traces/traces";
import { hostKey, type Host } from "@/types";
import { toast } from "@tuiparts/toast/solid";
import { hostname, homedir } from "node:os";
import { join } from "node:path";
import {
  createContext,
  createMemo,
  createSignal,
  onMount,
  useContext,
  type Accessor,
  type ParentProps,
} from "solid-js";

interface HostConnection {
  passphrase?: string;
}

interface HostsStore {
  hosts: Accessor<Host[]>;
  connectedHosts: Accessor<Host[]>;
  isConnected: (host: Host) => boolean;
  connectionFor: (host: Host) => HostConnection | undefined;
  connect: (host: Host, passphrase?: string) => Promise<void>;
  createHost: (host: Host) => Promise<void>;
  updateHost: (hostName: string, host: Host) => Promise<void>;
  deleteHost: (hostName: string) => Promise<void>;
}

const HostsContext = createContext<HostsStore>();

async function discoverLocalHost(): Promise<Host> {
  let name = hostname().trim() || "local";

  if (process.platform === "darwin") {
    try {
      const command = Bun.spawn(["scutil", "--get", "ComputerName"], {
        stdout: "pipe",
        stderr: "ignore",
      });
      const computerName = (await new Response(command.stdout).text()).trim();
      if ((await command.exited) === 0 && computerName) name = computerName;
    } catch {
      // Keep the portable hostname fallback.
    }
  }

  return {
    kind: "local",
    name,
    detail: `local · ${hostname() || "this machine"}`,
    count: "—",
  };
}

export function HostsProvider(props: ParentProps) {
  const sshConfig = new SshConfig(join(homedir(), ".ssh", "config"));
  const localHost = discoverLocalHost();
  const [hosts, setHosts] = createSignal<Host[]>([]);
  const [connections, setConnections] = createSignal<
    Record<string, HostConnection>
  >({});
  const isConnected = (host: Host) =>
    host.kind === "local" || connections()[hostKey(host)] !== undefined;
  const connectedHosts = createMemo(() => hosts().filter(isConnected));

  const refreshHosts = async (): Promise<void> => {
    const [local, sshHosts] = await Promise.all([
      localHost,
      sshConfig.parseConfig(),
    ]);
    setHosts([local, ...sshHosts]);
  };

  const removeConnections = (...names: string[]): void => {
    setConnections((current) => {
      const next = { ...current };
      for (const name of names) delete next[`ssh:${name}`];
      return next;
    });
  };

  onMount(() => {
    void refreshHosts().catch(async (error: unknown) => {
      console.log(error);
      setHosts([await localHost]);
    });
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
    createHost(host) {
      const operation = sshConfig.create(host).then(refreshHosts);
      toast.promise(operation, {
        loading: `Creating ${host.name}...`,
        success: {
          message: "Host created",
          description: `Created ${host.name}.`,
        },
        error: {
          message: "Create failed",
          description: `Could not create ${host.name}.`,
        },
      });
      return operation;
    },
    updateHost(hostName, host) {
      const operation = sshConfig.update(hostName, host).then(async () => {
        removeConnections(hostName, host.name);
        await refreshHosts();
      });
      toast.promise(operation, {
        loading: `Updating ${hostName}...`,
        success: {
          message: "Host updated",
          description: `Updated ${host.name}.`,
        },
        error: {
          message: "Update failed",
          description: `Could not update ${hostName}.`,
        },
      });
      return operation;
    },
    deleteHost(hostName) {
      const operation = sshConfig.delete(hostName).then(async () => {
        removeConnections(hostName);
        await refreshHosts();
      });
      toast.promise(operation, {
        loading: `Deleting ${hostName}...`,
        success: {
          message: "Host deleted",
          description: `Deleted ${hostName}.`,
        },
        error: {
          message: "Delete failed",
          description: `Could not delete ${hostName}.`,
        },
      });
      return operation;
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
