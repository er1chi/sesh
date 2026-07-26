import { HostsPanel } from "@/hosts-panel/hosts-panel";
import { MainView } from "@/main-view/main-view";
import { SearchBar } from "@/search-bar/search-bar";
import { StatusBar } from "@/status-bar/status-bar";
import { Toolbar } from "@/toolbar/toolbar";
import { APP_NAME, colors, sessions, type Zone } from "@/types";
import { moveInList } from "@/utils/navigation";
import {
  reactiveMatcherFromSignal,
  useBindings,
} from "@opentui/keymap/solid";
import { useRenderer } from "@opentui/solid";
import { createSignal, onMount } from "solid-js";

const zones: Zone[] = ["search", "toolbar", "hosts", "sessions", "resume"];

export function App() {
  const renderer = useRenderer();
  const [zone, setZone] = createSignal<Zone>("sessions");
  const navigationEnabled = reactiveMatcherFromSignal(
    zone,
    (current) => current !== "search",
  );
  const primaryPanelsEnabled = reactiveMatcherFromSignal(
    zone,
    (current) => current === "hosts" || current === "sessions",
  );

  const moveZone = (offset: number) => {
    setZone((current) => moveInList(zones, current, offset));
  };

  onMount(() => renderer.setTerminalTitle(APP_NAME));

  useBindings(() => ({
    commands: [
      { name: "app.focus-search", run: () => setZone("search") },
      { name: "app.focus-next-zone", run: () => moveZone(1) },
      { name: "app.focus-previous-zone", run: () => moveZone(-1) },
      {
        name: "app.escape",
        run() {
          if (zone() === "search") {
            setZone("sessions");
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

      <SearchBar active={zone() === "search"} />
      <Toolbar active={zone() === "toolbar"} />

      <box height={13} marginTop={1} flexDirection="row" gap={1}>
        <HostsPanel active={zone() === "hosts"} />
        <MainView
          sessions={sessions}
          active={
            zone() === "sessions"
              ? "sessions"
              : zone() === "resume"
                ? "resume"
                : null
          }
        />
      </box>

      <StatusBar zone={zone()} />
    </box>
  );
}
