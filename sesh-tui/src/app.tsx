import { SearchBar } from "@/components/search-bar";
import { StatusBar } from "@/components/status-bar";
import { Toolbar } from "@/components/toolbar";
import { HostsPanel } from "@/panels/hosts/hosts-panel";
import { SessionsPanel } from "@/panels/sessions/sessions-panel";
import { APP_NAME, colors, type Zone } from "@/types";
import { moveInList } from "@/utils/navigation";
import { reactiveMatcherFromSignal, useBindings } from "@opentui/keymap/solid";
import { useRenderer } from "@opentui/solid";
import { useDialogState } from "@tuiparts/dialog/solid";
import { Toaster } from "@tuiparts/toast/solid";
import { createEffect, createSignal, onMount } from "solid-js";

const zones: Zone[] = [
  "search",
  "toolbar",
  "hosts",
  "sessions",
  "agent-picker",
  "resume",
];
type PanelZone = Extract<Zone, "hosts" | "sessions">;

export function App() {
  const renderer = useRenderer();
  const dialogOpen = useDialogState((state) => state.isOpen);
  const [zone, setZone] = createSignal<Zone>("sessions");
  const [lastFocusedPanel, setLastFocusedPanel] =
    createSignal<PanelZone>("sessions");
  const appBindingsEnabled = reactiveMatcherFromSignal(
    dialogOpen,
    (isOpen) => !isOpen,
  );
  const navigationEnabled = reactiveMatcherFromSignal(
    () => !dialogOpen() && zone() !== "search",
  );
  const primaryPanelsEnabled = reactiveMatcherFromSignal(
    () => !dialogOpen() && (zone() === "hosts" || zone() === "sessions"),
  );

  const moveZone = (offset: number) => {
    setZone((current) => moveInList(zones, current, offset));
  };

  const sessionsPanelZone = () => {
    const currentZone = zone();
    return currentZone === "sessions" ||
      currentZone === "agent-picker" ||
      currentZone === "resume"
      ? currentZone
      : null;
  };

  createEffect(() => {
    const currentZone = zone();
    if (currentZone === "hosts" || currentZone === "sessions") {
      setLastFocusedPanel(currentZone);
    }
  });

  onMount(() => renderer.setTerminalTitle(APP_NAME));

  useBindings(() => ({
    enabled: appBindingsEnabled,
    commands: [
      { name: "app.focus-search", run: () => setZone("search") },
      { name: "app.focus-next-zone", run: () => moveZone(1) },
      { name: "app.focus-previous-zone", run: () => moveZone(-1) },
      {
        name: "app.escape",
        run() {
          if (zone() === "search") {
            setZone(lastFocusedPanel());
          } else {
            renderer.destroy();
          }
        },
      },
    ],
    bindings: [
      { key: "/", cmd: "app.focus-search" },
      { key: "tab", cmd: "app.focus-next-zone" },
      { key: "shift+tab", cmd: "app.focus-previous-zone" },
      { key: "escape", cmd: "app.escape" },
    ],
  }));

  useBindings(() => ({
    enabled: navigationEnabled,
    commands: [
      { name: "app.focus-hosts", run: () => setZone("hosts") },
      { name: "app.focus-sessions", run: () => setZone("sessions") },
    ],
    bindings: [
      { key: "0", cmd: "app.focus-hosts" },
      { key: "1", cmd: "app.focus-sessions" },
    ],
  }));

  useBindings(() => ({
    enabled: primaryPanelsEnabled,
    commands: [
      { name: "app.focus-left-panel", run: () => setZone("hosts") },
      { name: "app.focus-right-panel", run: () => setZone("sessions") },
    ],
    bindings: [
      { key: "h", cmd: "app.focus-left-panel" },
      { key: "l", cmd: "app.focus-right-panel" },
    ],
  }));

  return (
    <box
      flexDirection="column"
      width="100%"
      height="100%"
      paddingLeft={2}
      paddingRight={2}
    >
      <box height={1} flexDirection="row" justifyContent="space-between">
        <box flexDirection="row" gap={2}>
          <text fg={colors.blue}>
            <strong>{APP_NAME}</strong>
          </text>
          <text fg={colors.muted}>agent session manager</text>
        </box>
      </box>

      <SearchBar
        active={zone() === "search"}
        onSubmit={() => setZone("sessions")}
      />
      <Toolbar active={zone() === "toolbar"} />

      <box height={18} marginTop={1} flexDirection="row" gap={1}>
        <HostsPanel
          active={zone() === "hosts"}
          onFocusSessions={() => setZone("sessions")}
        />
        <SessionsPanel active={sessionsPanelZone()} />
      </box>

      <StatusBar zone={zone()} />
      <Toaster position="top-right" stackingMode="stack" visibleToasts={3} />
    </box>
  );
}
