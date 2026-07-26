import { useActiveFocus } from "@/hooks/use-active-focus";
import { colors } from "@/types";
import type { InputRenderable } from "@opentui/core";
import { useBindings } from "@opentui/keymap/solid";
import { createSignal } from "solid-js";

interface SearchBarProps {
  active: boolean;
  onSubmit: () => void;
}

export function SearchBar(props: SearchBarProps) {
  const [input, setInput] = createSignal<InputRenderable>();

  useBindings(() => ({
    target: input,
    commands: [{ name: "search.submit", run: () => props.onSubmit() }],
    bindings: [{ key: "return", cmd: "search.submit" }],
  }));

  useActiveFocus(() => props.active, input);

  return (
    <box
      height={3}
      marginTop={1}
      flexDirection="row"
      alignItems="center"
      focusable
      border
      borderColor={colors.border}
      focusedBorderColor={colors.blue}
      paddingLeft={1}
      paddingRight={1}
    >
      <text fg={props.active ? colors.blue : colors.dim}>/ </text>
      <input
        ref={(renderable) => setInput(renderable)}
        id="session-search"
        flexGrow={1}
        placeholder="search for sessions by content..."
        textColor={colors.foreground}
        cursorColor={colors.blue}
      />
    </box>
  );
}
