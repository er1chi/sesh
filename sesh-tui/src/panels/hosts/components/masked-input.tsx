import { colors } from "@/types";
import type { InputRenderable } from "@opentui/core";
import { createSignal, onMount } from "solid-js";

interface MaskedInputProps {
  id: string;
  placeholder?: string;
  onSubmit: (value: string) => void;
}

export function MaskedInput(props: MaskedInputProps) {
  const [input, setInput] = createSignal<InputRenderable>();
  const [value, setValue] = createSignal("");
  const maskedValue = () => "•".repeat(Array.from(value()).length);

  onMount(() => input()?.focus());

  return (
    <box
      height={3}
      position="relative"
      border
      borderColor={colors.border}
      focusedBorderColor={colors.blue}
      backgroundColor={colors.selected}
      paddingLeft={1}
      paddingRight={1}
    >
      <input
        ref={(renderable) => setInput(renderable)}
        id={props.id}
        flexGrow={1}
        placeholder={props.placeholder}
        placeholderColor={colors.dim}
        backgroundColor={colors.selected}
        focusedBackgroundColor={colors.selected}
        textColor={colors.selected}
        focusedTextColor={colors.selected}
        cursorColor={colors.blue}
        onInput={(nextValue) => setValue(nextValue)}
        onSubmit={() => props.onSubmit(value())}
      />
      <text
        position="absolute"
        left={1}
        top={0}
        fg={colors.foreground}
      >
        {maskedValue()}
      </text>
    </box>
  );
}
