import type { BoxProps } from "@opentui/solid";

export function SideBar(props: BoxProps) {
  return (
    <box {...props}>
      <text>sessions:</text>
    </box>
  );
}
