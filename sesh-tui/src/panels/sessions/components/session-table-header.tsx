import { colors } from "@/types";

export function SessionTableHeader() {
  return (
    <box
      height={1}
      flexShrink={0}
      paddingLeft={1}
      paddingRight={1}
      flexDirection="row"
    >
      <box width={2} flexShrink={0} />
      <text width={9} flexShrink={0} fg={colors.dim}>
        AGENT
      </text>
      <text minWidth={0} flexGrow={1} flexShrink={1} fg={colors.dim}>
        SESSION
      </text>
      <text width={14} flexShrink={0} fg={colors.dim}>
        SOURCE
      </text>
      <text width={7} flexShrink={0} fg={colors.dim}>
        UPDATED
      </text>
    </box>
  );
}
