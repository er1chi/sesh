import { createCliRenderer } from "@opentui/core";
import { KeymapProvider } from "@opentui/keymap/solid";
import { render } from "@opentui/solid";
import { DialogProvider } from "@tuiparts/dialog/solid";
import { App } from "@/app";
import { HostsProvider } from "@/panels/hosts/context/hosts";
import { SessionsProvider } from "@/panels/sessions/context/sessions";
import { AppConfigProvider } from "@/shared/context/app-state";
import { TraceSyncProvider } from "@/shared/context/trace-sync";
import { createAppKeymap } from "@/shared/keymap";
import { APP_HEIGHT } from "@/types";

const renderer = await createCliRenderer({
  screenMode: "split-footer",
  footerHeight: APP_HEIGHT,
  externalOutputMode: "capture-stdout",
  consoleMode: "disabled",
  clearOnShutdown: true,
  exitOnCtrlC: true,
  targetFps: 30,
});
const keymap = createAppKeymap(renderer);

await render(
  () => (
    <KeymapProvider keymap={keymap}>
      <AppConfigProvider>
        <HostsProvider>
          <TraceSyncProvider>
            <SessionsProvider>
              <DialogProvider>
                <App />
              </DialogProvider>
            </SessionsProvider>
          </TraceSyncProvider>
        </HostsProvider>
      </AppConfigProvider>
    </KeymapProvider>
  ),
  renderer,
);
