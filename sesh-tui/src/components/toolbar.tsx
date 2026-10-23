import { errorMessage } from "@/shared/errors";
import { Button } from "@/components/button";
import { useActiveFocus } from "@/hooks/use-active-focus";
import { Ingest } from "@/modules/ingest/ingest";
import { useTraceSync } from "@/shared/context/trace-sync";
import { colors } from "@/types";
import { wrapIndex, type NavigationDirection } from "@/utils/navigation";
import type { BoxRenderable } from "@opentui/core";
import { useBindings } from "@opentui/keymap/solid";
import { toast } from "@tuiparts/toast/solid";
import { createSignal } from "solid-js";

const CONTROL_COUNT = 5;

interface ToolbarProps {
  active: boolean;
}

export function Toolbar(props: ToolbarProps) {
  const traceSync = useTraceSync();
  const ingest = new Ingest();
  const [wrapper, setWrapper] = createSignal<BoxRenderable>();
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [isDownloading, setIsDownloading] = createSignal(false);

  const moveSelection = (direction: NavigationDirection) => {
    setSelectedIndex((index) => wrapIndex(index + direction, CONTROL_COUNT));
  };

  const syncLabel = () => {
    if (traceSync.isSyncing()) return "… syncing traces";
    if (isDownloading()) return "… waiting for download";
    if (Object.keys(traceSync.errors()).length > 0) {
      return "⚠ retry trace sync";
    }
    return "↻ ingest all hosts";
  };

  const downloadLabel = () => {
    if (isDownloading()) return "… downloading";
    if (traceSync.isSyncing()) return "… waiting for sync";
    return "↓ download all";
  };

  const downloadAll = () => {
    if (isDownloading()) return;

    setIsDownloading(true);
    const operation = ingest.ingest().finally(() => setIsDownloading(false));
    toast.promise(operation, {
      loading: "Normalizing all sessions...",
      success: (result) => ({
        message: "Download complete",
        description: `Wrote ${result.written} sessions to ${result.outputPath}${
          result.skipped > 0 ? `; skipped ${result.skipped}` : ""
        }.`,
      }),
      error: (cause) =>
        errorMessage(cause, "Could not normalize the mirrored sessions."),
    });
    void operation.catch(() => {});
  };

  useBindings(() => ({
    target: wrapper,
    commands: [
      { name: "toolbar.previous", run: () => moveSelection(-1) },
      { name: "toolbar.next", run: () => moveSelection(1) },
      {
        name: "toolbar.activate",
        run: () => {
          if (
            selectedIndex() === 1 &&
            !traceSync.isSyncing() &&
            !isDownloading()
          ) {
            void traceSync.syncConnectedHosts();
          } else if (selectedIndex() === 2 && !traceSync.isSyncing()) {
            downloadAll();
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
          label={syncLabel()}
        />
        <Button
          focused={props.active && selectedIndex() === 2}
          label={downloadLabel()}
        />
        <Button
          focused={props.active && selectedIndex() === 3}
          label="↑ upload"
          color={colors.purple}
        />
      </box>
      <box flexDirection="row" gap={1}>
        <text fg={colors.dim}>destination</text>
        <Button
          focused={props.active && selectedIndex() === 4}
          label="Hugging Face  ▾"
          color={colors.yellow}
        />
      </box>
    </box>
  );
}
