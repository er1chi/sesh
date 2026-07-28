import { useActiveFocus } from "@/hooks/use-active-focus";
import { colors } from "@/types";
import { wrapIndex, type NavigationDirection } from "@/utils/navigation";
import type { BoxRenderable, ScrollBoxRenderable } from "@opentui/core";
import { useBindings } from "@opentui/keymap/solid";
import { useDialog } from "@tuiparts/dialog/solid";
import { toast } from "@tuiparts/toast/solid";
import { For, createEffect, createSignal } from "solid-js";
import {
  ConnectHostDialog,
  type ConnectHostResult,
} from "./components/connect-host-dialog";
import { HostRow } from "./components/host-row";
import { useHosts } from "./context/hosts";

interface HostsPanelProps {
  active: boolean;
  onFocusSessions: () => void;
}

export function HostsPanel(props: HostsPanelProps) {
  const dialog = useDialog();
  const hostsStore = useHosts();
  const hosts = hostsStore.hosts;
  const [wrapper, setWrapper] = createSignal<BoxRenderable>();
  const [scrollbox, setScrollbox] = createSignal<ScrollBoxRenderable>();
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [connectionError, setConnectionError] = createSignal(false);

  const moveSelection = (direction: NavigationDirection) => {
    if (hosts().length === 0) return;

    setSelectedIndex((index) =>
      wrapIndex(index + direction, hosts().length),
    );
  };

  const activateSelectedHost = async () => {
    const index = selectedIndex();
    const host = hosts()[index];
    if (!host) return;

    if (hostsStore.isConnected(host)) {
      props.onFocusSessions();
      return;
    }

    const connection = await dialog.prompt<ConnectHostResult>({
      size: "small",
      style: {
        backgroundColor: "#16161e",
        border: true,
        borderColor: colors.blue,
        borderStyle: "rounded",
      },
      content: (ctx) => () => <ConnectHostDialog ctx={ctx} host={host} />,
    });
    if (!connection) return;

    const connectionPromise = hostsStore.connect(
      host,
      connection.passphrase,
    );
    toast.promise(connectionPromise, {
      loading: `Connecting to ${host.name}...`,
      success: {
        message: "Connected",
        description: `Connected to ${host.name}.`,
      },
      error: {
        message: "Connection failed",
        description: `Could not connect to ${host.name}.`,
      },
    });

    try {
      await connectionPromise;
      setConnectionError(false);
      // The dialog restores its saved focus on a timer after closing. Move to
      // sessions after that restoration so it cannot steal focus back.
      setTimeout(() => props.onFocusSessions(), 5);
    } catch {
      setConnectionError(true);
    }
  };

  useBindings(() => ({
    target: wrapper,
    commands: [
      { name: "hosts.previous", run: () => moveSelection(-1) },
      { name: "hosts.next", run: () => moveSelection(1) },
      { name: "hosts.activate", run: activateSelectedHost },
    ],
    bindings: [
      { key: "k", cmd: "hosts.previous" },
      { key: "up", cmd: "hosts.previous" },
      { key: "j", cmd: "hosts.next" },
      { key: "down", cmd: "hosts.next" },
      { key: "return", cmd: "hosts.activate" },
    ],
  }));

  useActiveFocus(() => props.active, wrapper);

  createEffect(() => {
    const maximum = Math.max(hosts().length - 1, 0);
    if (selectedIndex() > maximum) setSelectedIndex(maximum);
    scrollbox()?.scrollChildIntoView(`host-row-${selectedIndex()}`);
  });

  return (
    <box
      ref={(renderable) => setWrapper(renderable)}
      id="hosts-panel"
      width={29}
      flexDirection="column"
      focusable
      border
      borderColor={colors.border}
      focusedBorderColor={colors.blue}
      title="[0] Hosts"
      titleAlignment="left"
      bottomTitle={
        connectionError()
          ? "connection failed"
          : `${hostsStore.connectedHosts().length}/${hosts().length} connected`
      }
      bottomTitleAlignment="right"
    >
      <scrollbox
        ref={(renderable) => setScrollbox(renderable)}
        flexGrow={1}
        scrollX={false}
        scrollY
        viewportCulling
      >
        <For each={hosts()}>
          {(host, index) => (
            <HostRow
              host={host}
              connected={hostsStore.isConnected(host)}
              id={`host-row-${index()}`}
              focused={props.active && selectedIndex() === index()}
            />
          )}
        </For>
      </scrollbox>
    </box>
  );
}
