import { useDialog } from "@opentui-ui/dialog/solid";
import { useKeyboard, type BoxProps } from "@opentui/solid";
import { For } from "solid-js";
import { SettingsDialog } from "./components/settings-dialog";
import {
  options,
  type UserSettings,
  type InteractiveDialogState,
} from "./types";

export function StatusBar(props: BoxProps) {
  const dialog = useDialog();

  async function handleSettingsDialog() {
    const response = await dialog.prompt<UserSettings & InteractiveDialogState>(
      {
        // FOR SOLID: content: ContentAccessor where ContentAccessor: () => JSX
        content: (ctx) => () => <SettingsDialog ctx={ctx} />,
      },
    );

    if (!response || !response.isDirty) return
    // Maybe toast message: "No changes made." or similar

    // await saveUpdatedSettings()
    // toast("Saved updated settings")
  }

  useKeyboard(async (evt) => {
    if (evt.name === "0") {
      await handleSettingsDialog();
    }
  });

  return (
    <box {...props}>
      <For each={options}>
        {(option, idx) => {
          return (
            <text>
              [{idx()}] {option}
            </text>
          );
        }}
      </For>
    </box>
  );
}
