import { colors, type Session } from "@/types";
import type { TextNodeOptions } from "@opentui/core";
import { For, Show, createMemo } from "solid-js";
import { splitSearchHighlight } from "../utils/search-highlight";

const matchHighlight: TextNodeOptions = {
  fg: "#1a1b26",
  bg: colors.yellow,
};

interface SessionRowProps extends Session {
  id?: string;
  focused?: boolean;
}

export function SessionRow(props: SessionRowProps) {
  const titleSegments = createMemo(() =>
    splitSearchHighlight(props.title, props.searchMatch?.matchRanges ?? []),
  );

  return (
    <box
      id={props.id}
      height={1}
      flexDirection="row"
      backgroundColor={props.focused ? colors.selected : undefined}
      paddingLeft={1}
      paddingRight={1}
    >
      <text
        width={2}
        flexShrink={0}
        fg={props.focused ? colors.blue : colors.dim}
      >
        {props.focused ? "›" : " "}{" "}
      </text>
      <text width={9} flexShrink={0} fg={props.color}>
        {props.agent}
      </text>
      <text
        minWidth={0}
        flexGrow={1}
        flexShrink={1}
        fg={props.focused ? colors.foreground : "#a9b1d6"}
      >
        <For each={titleSegments()}>
          {(segment) => (
            <Show when={segment.matched} fallback={segment.text}>
              <span {...matchHighlight}>
                <strong>{segment.text}</strong>
              </span>
            </Show>
          )}
        </For>
      </text>
      <text width={14} flexShrink={0} fg={colors.muted}>
        {props.source}
      </text>
      <text width={7} flexShrink={0} fg={colors.dim}>
        {props.age}
      </text>
    </box>
  );
}
