import { colors, type Session } from "@/types";

interface SessionRowProps extends Session {
  focused?: boolean;
}

export function SessionRow(props: SessionRowProps) {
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
