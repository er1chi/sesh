import { createSignal, type Ref } from "solid-js";
import { useDialogKeyboard } from "@tuiparts/dialog/solid";

import type { PromptContext } from "@tuiparts/dialog/solid";
import type { InteractiveDialogState, UserSettings } from "./types";
import type { InputRenderable } from "@opentui/core";

interface ISettingsDialog {
  ctx: PromptContext<UserSettings & InteractiveDialogState>;
}

export function SettingsDialog(props: ISettingsDialog) {
  const [isDirty, setIsDirty] = createSignal(false);
  let inputRefs: Ref<InputRenderable | undefined>[] = [];

  useDialogKeyboard((key) => {
    if (key.ctrl) {
      if (key.name === "q") {
        props.ctx.dismiss();
      }

      if (key.name === "return") {
        props.ctx.resolve({
          settings: false,
          theme: "theme",
          isDirty: isDirty(),
        });
      }
    }
  }, props.ctx.dialogId);

  return (
    <box flexDirection="column">
      <box>
        <input />
      </box>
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
