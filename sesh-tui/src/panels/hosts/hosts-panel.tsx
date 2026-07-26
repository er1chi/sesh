import { useActiveFocus } from "@/hooks/use-active-focus";
import { colors, type Host } from "@/types";
import { wrapIndex, type NavigationDirection } from "@/utils/navigation";
import type { BoxRenderable, ScrollBoxRenderable } from "@opentui/core";
import { useBindings } from "@opentui/keymap/solid";
import { useDialog } from "@tuiparts/dialog/solid";
import { createEffect, createSignal, onMount } from "solid-js";
import {
  ConnectHostDialog,
  type ConnectHostResult,
} from "./components/connect-host-dialog";
import { HostRow } from "./components/host-row";
import { discoverHosts } from "./discover-hosts";

interface HostListItem extends Host {
  connected: boolean;
}

interface HostsPanelProps {
  active: boolean;
  onFocusSessions: () => void;
}

function withDemoConnectionState(hosts: Host[]): HostListItem[] {
  let remoteIndex = 0;

  return hosts.map((host) => ({
    ...host,
    connected: host.kind === "local" || remoteIndex++ % 2 === 1,
  }));
}

export function HostsPanel(props: HostsPanelProps) {
  const dialog = useDialog();
  const [wrapper, setWrapper] = createSignal<BoxRenderable>();
  const [scrollbox, setScrollbox] = createSignal<ScrollBoxRenderable>();
  const [hosts, setHosts] = createSignal<HostListItem[]>([
    {
      kind: "local",
      name: "local",
      detail: "local · this machine",
      count: "—",
      connected: true,
    },
  ]);
  const [selectedIndex, setSelectedIndex] = createSignal(0);

  onMount(() => {
    void discoverHosts().then((discoveredHosts) => {
      setHosts(withDemoConnectionState(discoveredHosts));
      setSelectedIndex((index) =>
        Math.min(index, Math.max(discoveredHosts.length - 1, 0)),
      );
    });
  });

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

    if (host.connected) {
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

    setHosts((currentHosts) =>
      currentHosts.map((currentHost, currentIndex) =>
        currentIndex === index
          ? { ...currentHost, connected: true }
          : currentHost,
      ),
    );

    // The dialog restores its saved focus on a timer after closing. Move to
    // sessions after that restoration so it cannot steal focus back.
    setTimeout(() => props.onFocusSessions(), 5);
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
    hosts();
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
      bottomTitle={`${hosts().filter((host) => host.connected).length}/${hosts().length} connected`}
      bottomTitleAlignment="right"
    >
      <scrollbox
        ref={(renderable) => setScrollbox(renderable)}
        flexGrow={1}
        scrollX={false}
        scrollY
        viewportCulling
      >
        {hosts().map((host, index) => (
          <HostRow
            host={host}
            connected={host.connected}
            id={`host-row-${index}`}
            focused={props.active && selectedIndex() === index}
          />
        ))}
      </scrollbox>
    </box>
  );
}
