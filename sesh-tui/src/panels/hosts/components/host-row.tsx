import { colors, type Host } from "@/types";
import { useHostDisplay } from "../utils/host-display";

interface HostRowProps {
  host: Host;
  connected: boolean;
  focused?: boolean;
  id: string;
}

export function HostRow(props: HostRowProps) {
  const hostDisplay = useHostDisplay(() => props.host);

  return (
    <box
      id={props.id}
      height={2}
      flexDirection="column"
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={props.focused ? colors.selected : undefined}
    >
      <box height={1} flexDirection="row" justifyContent="space-between">
        <box flexDirection="row">
          <text fg={props.focused ? colors.blue : colors.dim}>
            {props.focused ? "›" : " "}{" "}
          </text>
          <text fg={props.connected ? colors.green : colors.muted}>
            {props.connected ? "●" : "○"}{" "}
          </text>
          <text fg={colors.foreground}>
            <strong>{hostDisplay.name()}</strong>
          </text>
        </box>
        <text fg={colors.muted}>{props.host.count}</text>
      </box>
      <text fg={colors.dim}> {hostDisplay.detail()}</text>
    </box>
  );
}
