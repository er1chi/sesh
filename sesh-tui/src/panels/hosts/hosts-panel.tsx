import { useActiveFocus } from "@/hooks/use-active-focus";
import { colors, type Host } from "@/types";
import { wrapIndex, type NavigationDirection } from "@/utils/navigation";
import type { BoxRenderable, ScrollBoxRenderable } from "@opentui/core";
import { useBindings } from "@opentui/keymap/solid";
import { createEffect, createSignal, onMount } from "solid-js";
import { discoverHosts } from "./discover-hosts";

interface HostRowProps extends Host {
  focused?: boolean;
  id: string;
}

function HostRow(props: HostRowProps) {
  return (
    <box
      id={props.id}
      height={2}
      flexDirection="column"
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={props.focused ? colors.selected : undefined}
    >
      <box height={1} flexDirection="row" justifyContent="space-between">
        <text fg={props.kind === "local" ? colors.green : colors.foreground}>
          {props.focused ? "›" : props.kind === "local" ? "●" : "○"}{" "}
          <strong>{props.name}</strong>
        </text>
        <text fg={colors.muted}>{props.count}</text>
      </box>
      <text fg={colors.dim}> {props.detail}</text>
    </box>
  );
}

interface HostsPanelProps {
  active: boolean;
}

export function HostsPanel(props: HostsPanelProps) {
  const [wrapper, setWrapper] = createSignal<BoxRenderable>();
  const [scrollbox, setScrollbox] = createSignal<ScrollBoxRenderable>();
  const [hosts, setHosts] = createSignal<Host[]>([
    {
      kind: "local",
      name: "local",
      detail: "local · this machine",
      count: "—",
    },
  ]);
  const [selectedIndex, setSelectedIndex] = createSignal(0);

  onMount(() => {
    void discoverHosts().then((discoveredHosts) => {
      setHosts(discoveredHosts);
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

  useBindings(() => ({
    target: wrapper,
    commands: [
      { name: "hosts.previous", run: () => moveSelection(-1) },
      { name: "hosts.next", run: () => moveSelection(1) },
    ],
    bindings: [
      { key: "k", cmd: "hosts.previous" },
      { key: "up", cmd: "hosts.previous" },
      { key: "j", cmd: "hosts.next" },
      { key: "down", cmd: "hosts.next" },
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
      bottomTitle={`${hosts().length} available`}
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
            {...host}
            id={`host-row-${index}`}
            focused={props.active && selectedIndex() === index}
          />
        ))}
      </scrollbox>
    </box>
  );
}
