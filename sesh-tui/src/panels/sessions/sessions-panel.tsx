import { useActiveFocus } from "@/hooks/use-active-focus";
import { useSessions } from "./context/sessions";
import { Button } from "@/components/button";
import { colors, type Session } from "@/types";
import { wrapIndex, type NavigationDirection } from "@/utils/navigation";
import type { BoxRenderable } from "@opentui/core";
import { useBindings } from "@opentui/keymap/solid";
import { createEffect, createMemo, createSignal } from "solid-js";

const VISIBLE_SESSION_ROWS = 9;

interface SessionRowProps extends Session {
  focused?: boolean;
}

function SessionRow(props: SessionRowProps) {
  return (
    <box
      height={1}
      flexDirection="row"
      backgroundColor={props.focused ? colors.selected : undefined}
      paddingLeft={1}
      paddingRight={1}
    >
      <text fg={props.focused ? colors.blue : colors.dim}>
        {props.focused ? "›" : " "}{" "}
      </text>
      <text width={9} fg={props.color}>
        {props.agent}
      </text>
      <text
        flexGrow={1}
        fg={props.focused ? colors.foreground : "#a9b1d6"}
      >
        {props.title}
      </text>
      <text width={14} fg={colors.muted}>
        {props.source}
      </text>
      <text width={7} fg={colors.dim}>
        {props.age}
      </text>
    </box>
  );
}

type SessionsPanelZone = "sessions" | "resume" | null;

interface SessionsPanelProps {
  active: SessionsPanelZone;
}

export function SessionsPanel(props: SessionsPanelProps) {
  const sessionStore = useSessions();
  const sessions = sessionStore.sessions;
  const [sessionsPanel, setSessionsPanel] = createSignal<BoxRenderable>();
  const [resumeControls, setResumeControls] = createSignal<BoxRenderable>();
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [resumeIndex, setResumeIndex] = createSignal(0);

  const moveSession = (direction: NavigationDirection) => {
    if (sessions().length === 0) return;
    setSelectedIndex((index) =>
      wrapIndex(index + direction, sessions().length),
    );
  };

  const moveResumeControl = (direction: NavigationDirection) => {
    setResumeIndex((index) => wrapIndex(index + direction, 2));
  };

  useBindings(() => ({
    target: sessionsPanel,
    targetMode: "focus",
    commands: [
      { name: "sessions.previous", run: () => moveSession(-1) },
      { name: "sessions.next", run: () => moveSession(1) },
    ],
    bindings: [
      { key: "k", cmd: "sessions.previous" },
      { key: "up", cmd: "sessions.previous" },
      { key: "j", cmd: "sessions.next" },
      { key: "down", cmd: "sessions.next" },
    ],
  }));

  useBindings(() => ({
    target: resumeControls,
    targetMode: "focus",
    commands: [
      { name: "resume.previous", run: () => moveResumeControl(-1) },
      { name: "resume.next", run: () => moveResumeControl(1) },
    ],
    bindings: [
      { key: "h", cmd: "resume.previous" },
      { key: "left", cmd: "resume.previous" },
      { key: "l", cmd: "resume.next" },
      { key: "right", cmd: "resume.next" },
    ],
  }));

  useActiveFocus(() => props.active === "sessions", sessionsPanel);
  useActiveFocus(() => props.active === "resume", resumeControls);

  createEffect(() => {
    setSelectedIndex((index) =>
      Math.min(index, Math.max(sessions().length - 1, 0)),
    );
  });

  const currentSession = () => sessions()[selectedIndex()];
  const visibleSessions = createMemo(() => {
    const maximumStart = Math.max(
      sessions().length - VISIBLE_SESSION_ROWS,
      0,
    );
    const start = Math.min(
      Math.max(selectedIndex() - VISIBLE_SESSION_ROWS + 1, 0),
      maximumStart,
    );
    return sessions()
      .slice(start, start + VISIBLE_SESSION_ROWS)
      .map((session, offset) => ({ session, index: start + offset }));
  });
  const currentTitle = () => {
    const session = currentSession();
    return session ? sessionStore.titleFor(session) : "No sessions";
  };

  createEffect(() => {
    sessionStore.loadTitles(
      visibleSessions().map(({ session }) => session),
    );
  });

  return (
    <box
      ref={(renderable) => setSessionsPanel(renderable)}
      id="sessions-panel"
      flexGrow={1}
      flexDirection="column"
      focusable
      border
      borderColor={colors.border}
      focusedBorderColor={colors.blue}
      title="[1] Sessions"
      titleAlignment="left"
      bottomTitle={
        sessionStore.error()
          ? "search unavailable"
          : `${sessionStore.isLoading() ? "loading · " : ""}${sessions().length} sessions`
      }
      bottomTitleAlignment="right"
    >
      <box
        height={1}
        paddingLeft={2}
        paddingRight={1}
        flexDirection="row"
      >
        <text width={9} fg={colors.dim}>
          AGENT
        </text>
        <text flexGrow={1} fg={colors.dim}>
          SESSION
        </text>
        <text width={14} fg={colors.dim}>
          SOURCE
        </text>
        <text width={7} fg={colors.dim}>
          UPDATED
        </text>
      </box>

      {visibleSessions().map(({ session, index }) => (
        <SessionRow
          {...session}
          title={sessionStore.titleFor(session)}
          focused={props.active === "sessions" && selectedIndex() === index}
        />
      ))}

      <box
        height={1}
        marginTop={1}
        paddingLeft={1}
        paddingRight={1}
        flexDirection="row"
        justifyContent="space-between"
      >
        <text fg={colors.foreground}>
          <strong>{currentTitle()}</strong>
        </text>
        <text fg={colors.dim}>
          {currentSession()?.turns ?? "0"} turns · {currentSession()?.path ?? "—"}
        </text>
      </box>

      <box
        height={1}
        paddingLeft={1}
        paddingRight={1}
        flexDirection="row"
        justifyContent="space-between"
      >
        <text fg={colors.muted}>
          Started in {currentSession()?.agent ?? "—"} on {currentSession()?.source ?? "—"}
        </text>
        <box
          ref={(renderable) => setResumeControls(renderable)}
          id="resume-controls"
          flexDirection="row"
          gap={1}
          focusable
        >
          <text fg={colors.dim}>resume with</text>
          <Button
            focused={props.active === "resume" && resumeIndex() === 0}
            label="pi  ▾"
            color={colors.blue}
          />
          <Button
            focused={props.active === "resume" && resumeIndex() === 1}
            label="Resume ↗"
            color={colors.green}
          />
        </box>
      </box>

      <box height={1} paddingLeft={1}>
        <text fg={colors.dim}>
          Available agents: pi · codex · claude · gemini · custom…
        </text>
      </box>
    </box>
  );
}
