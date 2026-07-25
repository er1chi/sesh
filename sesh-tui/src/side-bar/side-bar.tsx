import { colors, type SessionSource } from "@/types";

interface SourceRowProps extends SessionSource {
  focused?: boolean;
}

function SourceRow(props: SourceRowProps) {
  return (
    <box
      height={2}
      flexDirection="column"
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={props.focused ? colors.selected : undefined}
    >
      <box height={1} flexDirection="row" justifyContent="space-between">
        <text fg={props.status === "online" ? colors.green : colors.dim}>
          {props.focused ? "›" : props.status === "online" ? "●" : "○"}{" "}
          <strong>{props.name}</strong>
        </text>
        <text fg={colors.muted}>{props.count}</text>
      </box>
      <text fg={colors.dim}>  {props.detail}</text>
    </box>
  );
}

interface SideBarProps {
  sources: SessionSource[];
  focused: boolean;
  selectedIndex: number;
}

export function SideBar(props: SideBarProps) {
  const connectedCount = () =>
    props.sources.filter((source) => source.status === "online").length;

  return (
    <box
      width={29}
      flexDirection="column"
      border
      borderColor={props.focused ? colors.blue : colors.border}
      title="[0] Hosts"
      titleAlignment="left"
      bottomTitle={`${connectedCount()} connected`}
      bottomTitleAlignment="right"
    >
      {props.sources.map((source, index) => (
        <SourceRow
          {...source}
          focused={props.focused && props.selectedIndex === index}
        />
      ))}

    </box>
  );
}
