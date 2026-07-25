import { MainView } from "@/main-view/main-view";
import { SideBar } from "@/side-bar/side-bar";
import { Button } from "@/shared/ui/button";
import { StatusBar } from "@/status-bar/status-bar";
import {
  APP_NAME,
  colors,
  sessions,
  sources,
  type Zone,
} from "@/types";
import type { InputRenderable } from "@opentui/core";
import { useBindings } from "@opentui/keymap/solid";
import { useKeyboard, useRenderer } from "@opentui/solid";
import { createSignal, onMount } from "solid-js";

const zones: Zone[] = ["search", "toolbar", "sources", "sessions", "resume"];

export function App() {
  const renderer = useRenderer();
  const [zone, setZone] = createSignal<Zone>("sessions");
  const [toolbarIndex, setToolbarIndex] = createSignal(0);
  const [sourceIndex, setSourceIndex] = createSignal(0);
  const [sessionIndex, setSessionIndex] = createSignal(0);
  const [resumeIndex, setResumeIndex] = createSignal(0);
  let searchInput: InputRenderable | undefined;

  const wrap = (value: number, length: number) =>
    (value + length) % length;

  const moveZone = (amount: number) => {
    setZone(
      (current) =>
        zones[wrap(zones.indexOf(current) + amount, zones.length)] ??
        "sessions",
    );
  };

  onMount(() => renderer.setTerminalTitle(APP_NAME));

  useBindings(() => ({
    commands: [
      {
        name: "focus-session-search",
        run() {
          setZone("search");
          searchInput?.focus();
        },
      },
    ],
    bindings: [{ key: "/", cmd: "focus-session-search" }],
  }));

  useKeyboard((key) => {
    if (key.name === "escape") {
      if (zone() === "search") {
        searchInput?.blur();
        setZone("sessions");
        return;
      }

      renderer.destroy();
      return;
    }

    if (key.name === "tab") {
      key.preventDefault();
      searchInput?.blur();
      moveZone(key.shift ? -1 : 1);
      return;
    }

    if (zone() === "search") return;

    if (key.name === "0") {
      key.preventDefault();
      setZone("sources");
      return;
    }

    if (key.name === "1") {
      key.preventDefault();
      setZone("sessions");
      return;
    }

    if (key.name === "h" && (zone() === "sources" || zone() === "sessions")) {
      key.preventDefault();
      setZone("sources");
      return;
    }

    if (key.name === "l" && (zone() === "sources" || zone() === "sessions")) {
      key.preventDefault();
      setZone("sessions");
      return;
    }

    const verticalDirection =
      key.name === "up" || key.name === "k"
        ? -1
        : key.name === "down" || key.name === "j"
          ? 1
          : 0;
    const horizontalDirection =
      key.name === "left" || key.name === "h"
        ? -1
        : key.name === "right" || key.name === "l"
          ? 1
          : 0;

    if (zone() === "sources" && verticalDirection) {
      key.preventDefault();
      setSourceIndex((index) =>
        wrap(index + verticalDirection, sources.length),
      );
    }

    if (zone() === "sessions" && verticalDirection) {
      key.preventDefault();
      setSessionIndex((index) =>
        wrap(index + verticalDirection, sessions.length),
      );
    }

    if (zone() === "toolbar" && horizontalDirection) {
      key.preventDefault();
      setToolbarIndex((index) => wrap(index + horizontalDirection, 4));
    }

    if (zone() === "resume" && horizontalDirection) {
      key.preventDefault();
      setResumeIndex((index) => wrap(index + horizontalDirection, 2));
    }
  });

  const connectedCount = sources.filter(
    (source) => source.status === "online",
  ).length;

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
          <text fg={colors.muted}>sessions across every machine</text>
        </box>
        <text fg={colors.green}>● {connectedCount} sources connected</text>
      </box>

      <box
        height={3}
        marginTop={1}
        flexDirection="row"
        alignItems="center"
        border
        borderColor={zone() === "search" ? colors.blue : colors.border}
        paddingLeft={1}
        paddingRight={1}
      >
        <text fg={zone() === "search" ? colors.blue : colors.dim}>/ </text>
        <input
          ref={(input) => (searchInput = input)}
          flexGrow={1}
          placeholder="search for sessions by content..."
          textColor={colors.foreground}
          cursorColor={colors.blue}
        />
      </box>

      <box
        height={1}
        marginTop={1}
        flexDirection="row"
        justifyContent="space-between"
      >
        <box flexDirection="row" gap={1}>
          <Button
            focused={zone() === "toolbar" && toolbarIndex() === 0}
            label="＋ host"
            color={colors.blue}
          />
          <Button
            focused={zone() === "toolbar" && toolbarIndex() === 1}
            label="↓ download all .jsonl"
          />
          <Button
            focused={zone() === "toolbar" && toolbarIndex() === 2}
            label="↑ upload"
            color={colors.purple}
          />
        </box>
        <box flexDirection="row" gap={1}>
          <text fg={colors.dim}>destination</text>
          <Button
            focused={zone() === "toolbar" && toolbarIndex() === 3}
            label="Hugging Face  ▾"
            color={colors.yellow}
          />
        </box>
      </box>

      <box height={13} marginTop={1} flexDirection="row" gap={1}>
        <SideBar
          sources={sources}
          focused={zone() === "sources"}
          selectedIndex={sourceIndex()}
        />
        <MainView
          sessions={sessions}
          selectedIndex={sessionIndex()}
          sessionsFocused={zone() === "sessions"}
          resumeFocused={zone() === "resume"}
          resumeIndex={resumeIndex()}
        />
      </box>

      <StatusBar zone={zone()} />
    </box>
  );
}
