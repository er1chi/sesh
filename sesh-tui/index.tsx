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
import {
  errorMessage,
  installErrorHandlers,
  notifyError,
} from "@/shared/errors";
import { Toaster } from "@tuiparts/toast/solid";
import { ErrorBoundary } from "solid-js";
import { APP_HEIGHT } from "@/types";

const renderer = await createCliRenderer({
  screenMode: "split-footer",
  footerHeight: APP_HEIGHT,
  externalOutputMode: "capture-stdout",
  consoleMode: "console-overlay",
  openConsoleOnError: false,
  clearOnShutdown: true,
  exitOnCtrlC: true,
  targetFps: 30,
});
installErrorHandlers(renderer);
const keymap = createAppKeymap(renderer);

try {
  await render(
    () => (
      <KeymapProvider keymap={keymap}>
        <Toaster position="top-right" stackingMode="stack" visibleToasts={3} />
        <ErrorBoundary
          fallback={(cause: unknown) => {
            notifyError(cause);
            return (
              <text>
                Sesh could not display this screen. Press Ctrl+Q to exit.
              </text>
            );
          }}
        >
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
        </ErrorBoundary>
      </KeymapProvider>
    ),
    renderer,
  );
} catch (cause) {
  renderer.destroy();
  process.exitCode = 1;
  process.stderr.write(`${errorMessage(cause, "Sesh could not start.")}\n`);
}
