import { useActiveFocus } from "@/hooks/use-active-focus";
import { useSessions } from "@/panels/sessions/context/sessions";
import { colors } from "@/types";
import type { InputRenderable } from "@opentui/core";
import { useBindings } from "@opentui/keymap/solid";
import { createSignal, onCleanup } from "solid-js";

const SEARCH_DEBOUNCE_MS = 300;

interface SearchBarProps {
  active: boolean;
  onSubmit: () => void;
}

export function SearchBar(props: SearchBarProps) {
  const sessions = useSessions();
  const [search, setSearch] = createSignal(sessions.query());
  const [input, setInput] = createSignal<InputRenderable>();
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  const updateSearch = (value: string) => {
    setSearch(value);
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = undefined;
      sessions.setQuery(value);
    }, SEARCH_DEBOUNCE_MS);
  };

  const submitSearch = () => {
    if (searchTimer) clearTimeout(searchTimer);
    sessions.setQuery(search());
    props.onSubmit();
  };

  onCleanup(() => {
    if (searchTimer) clearTimeout(searchTimer);
  });

  useBindings(() => ({
    target: input,
    commands: [{ name: "search.submit", run: submitSearch }],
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
        value={search()}
        onInput={updateSearch}
        textColor={colors.foreground}
        cursorColor={colors.blue}
      />
    </box>
  );
}
