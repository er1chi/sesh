import { colors, type Zone } from "@/types";

interface StatusBarProps {
  zone: Zone;
}

export function StatusBar(props: StatusBarProps) {
  return (
    <box
      height={1}
      marginTop={1}
      flexDirection="row"
      justifyContent="space-between"
    >
      <text fg={colors.dim}>
        / search  ·  0/1 panels  ·  j/k rows  ·  gg/G first/last  ·  Enter open/connect  ·  h/l panel  ·  Tab controls  ·  Esc quit
      </text>
      <text fg={colors.blue}>{props.zone}</text>
    </box>
  );
}
