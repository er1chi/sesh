import { useActiveFocus } from "@/hooks/use-active-focus";
import { Button } from "@/components/button";
import { useTraceSync } from "@/shared/context/trace-sync";
import { colors } from "@/types";
import { wrapIndex, type NavigationDirection } from "@/utils/navigation";
import type { BoxRenderable } from "@opentui/core";
import { useBindings } from "@opentui/keymap/solid";
import { createSignal } from "solid-js";

const CONTROL_COUNT = 4;

interface ToolbarProps {
  active: boolean;
}

export function Toolbar(props: ToolbarProps) {
  const traceSync = useTraceSync();
  const [wrapper, setWrapper] = createSignal<BoxRenderable>();
  const [selectedIndex, setSelectedIndex] = createSignal(0);

  const moveSelection = (direction: NavigationDirection) => {
    setSelectedIndex((index) => wrapIndex(index + direction, CONTROL_COUNT));
  };

  useBindings(() => ({
    target: wrapper,
    commands: [
      { name: "toolbar.previous", run: () => moveSelection(-1) },
      { name: "toolbar.next", run: () => moveSelection(1) },
      {
        name: "toolbar.activate",
        run: () => {
          if (selectedIndex() === 1 && !traceSync.isSyncing()) {
            void traceSync.syncConnectedHosts();
          }
        },
      },
    ],
    bindings: [
      { key: "h", cmd: "toolbar.previous" },
      { key: "left", cmd: "toolbar.previous" },
      { key: "l", cmd: "toolbar.next" },
      { key: "right", cmd: "toolbar.next" },
      { key: "return", cmd: "toolbar.activate" },
    ],
  }));

  useActiveFocus(() => props.active, wrapper);

  return (
    <box
      ref={(renderable) => setWrapper(renderable)}
      id="toolbar"
      height={1}
      marginTop={1}
      flexDirection="row"
      justifyContent="space-between"
      focusable
    >
      <box flexDirection="row" gap={1}>
        <Button
          focused={props.active && selectedIndex() === 0}
          label="＋ host"
          color={colors.blue}
        />
        <Button
          focused={props.active && selectedIndex() === 1}
          label={
            traceSync.isSyncing()
              ? "… syncing traces"
              : Object.keys(traceSync.errors()).length > 0
                ? "⚠ retry trace sync"
                : "↻ ingest all hosts"
          }
        />
        <Button
          focused={props.active && selectedIndex() === 2}
          label="↑ upload"
          color={colors.purple}
        />
      </box>
      <box flexDirection="row" gap={1}>
        <text fg={colors.dim}>destination</text>
        <Button
          focused={props.active && selectedIndex() === 3}
          label="Hugging Face  ▾"
          color={colors.yellow}
        />
      </box>
    </box>
  );
}
