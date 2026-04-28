import { createSignal } from "solid-js";
import { useDialogKeyboard } from "@opentui-ui/dialog/solid";

import type { PromptContext } from "@opentui-ui/dialog/solid";
import type { InteractiveDialogState, UserSettings } from "../types";

interface ISettingsDialog {
  ctx: PromptContext<UserSettings & InteractiveDialogState>;
}

export function SettingsDialog({ ctx }: ISettingsDialog) {
  const [isDirty, setIsDirty] = createSignal(false)

  useDialogKeyboard((key) => {
    if (key.ctrl) {
      if (key.name === "q") {
        ctx.dismiss();
      }

      if (key.name === "return") {
        ctx.resolve({
          settings: false,
          isDirty: isDirty()
        });
      }
    }
  }, ctx.dialogId);

  return (
    <box>
      <box
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
      >
        <text>ctrl + q cancel</text>
        <text>ctrl + enter save</text>
      </box>
    </box>
  );
}
