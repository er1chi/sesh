import { colors } from "@/types";
import type { PromptContext } from "@tuiparts/dialog/solid";
import { createMemo } from "solid-js";

interface AgentPickerDialogProps {
  agents: string[];
  selectedAgent: string;
  ctx: PromptContext<string>;
}

export function AgentPickerDialog(props: AgentPickerDialogProps) {
  const options = createMemo(() =>
    props.agents.map((agent) => ({
      name: agent,
      description: "",
      value: agent,
    })),
  );
  const selectedIndex = createMemo(() =>
    Math.max(props.agents.indexOf(props.selectedAgent), 0),
  );

  return (
    <box flexDirection="column" gap={1}>
      <text fg={colors.blue}>
        <strong>Resume with</strong>
      </text>
      <select
        height={Math.min(props.agents.length, 8)}
        options={options()}
        selectedIndex={selectedIndex()}
        selectedBackgroundColor={colors.selected}
        selectedTextColor={colors.foreground}
        focused
        onSelect={(_index, option) => {
          if (option) props.ctx.resolve(String(option.value ?? option.name));
        }}
      />
      <box flexDirection="row" justifyContent="space-between">
        <text fg={colors.dim}>Esc cancel</text>
        <text fg={colors.green}>Enter choose</text>
      </box>
    </box>
  );
}
