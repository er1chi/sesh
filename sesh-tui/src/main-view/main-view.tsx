import { Button } from "@/shared/ui/button";
import { colors, type Session } from "@/types";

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

interface MainViewProps {
  sessions: Session[];
  selectedIndex: number;
  sessionsFocused: boolean;
  resumeFocused: boolean;
  resumeIndex: number;
}

export function MainView(props: MainViewProps) {
  const currentSession = () => props.sessions[props.selectedIndex];

  return (
    <box
      flexGrow={1}
      flexDirection="column"
      border
      borderColor={
        props.sessionsFocused || props.resumeFocused
          ? colors.blue
          : colors.border
      }
      title="[1] Sessions"
      titleAlignment="left"
      bottomTitle="247 total"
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

      {props.sessions.map((session, index) => (
        <SessionRow
          {...session}
          focused={props.sessionsFocused && props.selectedIndex === index}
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
          <strong>{currentSession()?.title ?? "No sessions"}</strong>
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
        <box flexDirection="row" gap={1}>
          <text fg={colors.dim}>resume with</text>
          <Button
            focused={props.resumeFocused && props.resumeIndex === 0}
            label="pi  ▾"
            color={colors.blue}
          />
          <Button
            focused={props.resumeFocused && props.resumeIndex === 1}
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
