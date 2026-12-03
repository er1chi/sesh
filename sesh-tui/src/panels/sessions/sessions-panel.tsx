import { notifyError } from "@/shared/errors";
import { Button } from "@/components/button";
import { useActiveFocus } from "@/hooks/use-active-focus";
import { colors } from "@/types";
import type { NavigationDirection } from "@/utils/navigation";
import type { BoxRenderable, ScrollBoxRenderable } from "@opentui/core";
import { useBindings } from "@opentui/keymap/solid";
import { useDialog } from "@tuiparts/dialog/solid";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { AgentPickerDialog } from "./components/agent-picker-dialog";
import { SessionRow } from "./components/session-row";
import { SessionTableHeader } from "./components/session-table-header";
import { useSessions } from "./context/sessions";
import { moveSessionIndex } from "./utils/session-navigation";
import { displayWorkingDirectory } from "./utils/working-directory";

const METADATA_PREFETCH_ROWS = 24;
const sessionDialogStyle = {
  backgroundColor: "#16161e",
  border: true,
  borderColor: colors.blue,
  borderStyle: "rounded",
} as const;

type SessionsPanelZone = "sessions" | "agent-picker" | "resume" | null;

interface SessionsPanelProps {
  active: SessionsPanelZone;
}

export function SessionsPanel(props: SessionsPanelProps) {
  const dialog = useDialog();
  const sessionStore = useSessions();
  const sessions = sessionStore.sessions;
  const [sessionsPanel, setSessionsPanel] = createSignal<BoxRenderable>();
  const [sessionsList, setSessionsList] = createSignal<ScrollBoxRenderable>();
  const [agentPickerControl, setAgentPickerControl] =
    createSignal<BoxRenderable>();
  const [resumeControl, setResumeControl] = createSignal<BoxRenderable>();
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [selectedAgents, setSelectedAgents] = createSignal<
    Record<string, string>
  >({});
  const currentSession = () => sessions()[selectedIndex()];
  const availableAgents = createMemo(() => {
    const session = currentSession();
    return session ? sessionStore.availableAgentsFor(session) : [];
  });
  const selectedAgent = createMemo(() => {
    const session = currentSession();
    return session
      ? (selectedAgents()[session.relativePath] ?? session.agent)
      : "";
  });

  const moveSession = (direction: NavigationDirection) => {
    if (sessions().length === 0) return;
    setSelectedIndex((index) =>
      moveSessionIndex(index, direction, sessions().length),
    );
  };

  const chooseAgent = async () => {
    const agents = availableAgents();
    if (agents.length === 0) return;

    const agent = await dialog.prompt<string>({
      size: "small",
      style: sessionDialogStyle,
      content: (ctx) => () => (
        <AgentPickerDialog
          agents={agents}
          selectedAgent={selectedAgent()}
          ctx={ctx}
        />
      ),
    });
    const session = currentSession();
    if (agent && session) {
      setSelectedAgents((current) => ({
        ...current,
        [session.relativePath]: agent,
      }));
    }
  };

  const launchSession = async () => {
    const agent = selectedAgent();
    if (!agent) return;

    await dialog.alert({
      size: "small",
      style: sessionDialogStyle,
      content: () => () => (
        <box flexDirection="column" gap={1}>
          <text fg={colors.foreground}>
            Launching session in <strong>{agent}</strong>
          </text>
          <text fg={colors.dim}>Esc close</text>
        </box>
      ),
    });
  };

  const setupSessionsList = (scrollbox: ScrollBoxRenderable) => {
    scrollbox.verticalScrollBar.visible = false;
    scrollbox.horizontalScrollBar.visible = false;
    setSessionsList(scrollbox);
  };

  useBindings(() => ({
    target: sessionsPanel,
    targetMode: "focus",
    commands: [
      { name: "sessions.previous", run: () => moveSession(-1) },
      { name: "sessions.next", run: () => moveSession(1) },
      { name: "sessions.first", run: () => setSelectedIndex(0) },
      {
        name: "sessions.last",
        run: () => setSelectedIndex(Math.max(sessions().length - 1, 0)),
      },
    ],
    bindings: [
      { key: "k", cmd: "sessions.previous" },
      { key: "up", cmd: "sessions.previous" },
      { key: "j", cmd: "sessions.next" },
      { key: "down", cmd: "sessions.next" },
      { key: "gg", cmd: "sessions.first" },
      { key: "shift+g", cmd: "sessions.last" },
    ],
  }));

  useBindings(() => ({
    target: agentPickerControl,
    targetMode: "focus",
    commands: [
      {
        name: "agent-picker.open",
        run: () =>
          void chooseAgent().catch((cause: unknown) =>
            notifyError(cause, "Could not open the agent picker."),
          ),
      },
    ],
    bindings: [{ key: "return", cmd: "agent-picker.open" }],
  }));

  useBindings(() => ({
    target: resumeControl,
    targetMode: "focus",
    commands: [
      {
        name: "resume.launch",
        run: () =>
          void launchSession().catch((cause: unknown) =>
            notifyError(cause, "Could not launch the session."),
          ),
      },
    ],
    bindings: [{ key: "return", cmd: "resume.launch" }],
  }));

  useActiveFocus(() => props.active === "sessions", sessionsPanel);
  useActiveFocus(() => props.active === "agent-picker", agentPickerControl);
  useActiveFocus(() => props.active === "resume", resumeControl);

  createEffect(() => {
    setSelectedIndex((index) =>
      Math.min(index, Math.max(sessions().length - 1, 0)),
    );
  });

  const currentTitle = () => {
    const session = currentSession();
    return session ? sessionStore.titleFor(session) : "No sessions";
  };
  const currentWorkingDirectory = () => {
    const session = currentSession();
    return displayWorkingDirectory(
      session ? sessionStore.workingDirectoryFor(session) : undefined,
    );
  };

  createEffect(() => {
    const session = currentSession();
    if (session) sessionStore.loadAvailableAgents(session);
  });

  createEffect(() => {
    const index = selectedIndex();
    const currentSessions = sessions();
    const start = Math.max(index - METADATA_PREFETCH_ROWS, 0);
    const end = Math.min(
      index + METADATA_PREFETCH_ROWS,
      currentSessions.length,
    );
    sessionStore.loadMetadata(currentSessions.slice(start, end));
    sessionsList()?.scrollChildIntoView(`session-row-${index}`);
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
      <SessionTableHeader />

      <scrollbox
        ref={setupSessionsList}
        minHeight={0}
        flexGrow={1}
        flexShrink={1}
        scrollX={false}
        scrollY
        viewportCulling
      >
        <Show
          when={sessions().length > 0}
          fallback={
            <box height="100%" alignItems="center" justifyContent="center">
              <text fg={colors.muted}>
                No sessions here yet — get to prompting!
              </text>
            </box>
          }
        >
          <For each={sessions()}>
            {(session, index) => (
              <SessionRow
                {...session}
                id={`session-row-${index()}`}
                title={
                  session.searchMatch?.lineContent ??
                  sessionStore.titleFor(session)
                }
                focused={
                  props.active === "sessions" && selectedIndex() === index()
                }
              />
            )}
          </For>
        </Show>
      </scrollbox>

      <box
        height={3}
        flexShrink={0}
        marginTop={1}
        paddingLeft={1}
        paddingRight={1}
        flexDirection="column"
      >
        <box height={1} flexDirection="row" justifyContent="space-between">
          <text fg={colors.foreground}>
            <strong>{currentTitle()}</strong>
          </text>
          <text fg={colors.dim}>
            {currentSession()?.turns ?? "0"} turns · {currentWorkingDirectory()}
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
            Started in {currentSession()?.agent ?? "—"} on{" "}
            {currentSession()?.source ?? "—"}
          </text>
          <box flexDirection="row" gap={1}>
            <text fg={colors.dim}>resume with</text>
            <box
              ref={(renderable) => setAgentPickerControl(renderable)}
              id="agent-picker-control"
              focusable
            >
              <Button
                focused={props.active === "agent-picker"}
                label={`${selectedAgent() || "—"}  ▾`}
                color={colors.blue}
              />
            </box>
            <box
              ref={(renderable) => setResumeControl(renderable)}
              id="resume-control"
              focusable
            >
              <Button
                focused={props.active === "resume"}
                label="Resume ↗"
                color={colors.green}
              />
            </box>
          </box>
        </box>

        <box height={1} paddingLeft={1}>
          <text fg={colors.dim}>
            Available agents: {availableAgents().join(" · ") || "none"}
          </text>
        </box>
      </box>
    </box>
  );
}
