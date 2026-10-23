import { notifyError } from "@/shared/errors";
import type { CliRenderer } from "@opentui/core";
import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui";

export function createAppKeymap(renderer: CliRenderer) {
  const keymap = createDefaultOpenTuiKeymap(renderer);
  keymap.on("error", (event) =>
    notifyError(event.error, "Could not complete the action."),
  );

  keymap.registerLayer({
    commands: [
      {
        name: "quit",
        run: () => {
          renderer.destroy();
        },
      },
    ],
    bindings: [
      // ctrl+q so plain "q" can be typed into form inputs
      { key: "ctrl+q", cmd: "quit" },
    ],
  });

  return keymap;
}
