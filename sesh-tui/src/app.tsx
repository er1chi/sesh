import { SideBar } from "@/side-bar/side-bar.tsx";
import { MainView } from "@/main-view/main-view.tsx";
import { StatusBar } from "@/status-bar/status-bar.tsx";
import { onMount } from "solid-js";
import { useRenderer } from "@opentui/solid";
import { DialogProvider } from "@opentui-ui/dialog/solid";
import { Toaster } from "@opentui-ui/toast/solid";
import { KeymapProvider } from "@opentui/keymap/solid";
import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui";
import { createCliRenderer } from "@opentui/core";
import { APP_NAME } from "./types";

const renderer = await createCliRenderer()
const keymap = createDefaultOpenTuiKeymap(renderer)

export function App() {
  const renderer = useRenderer();

  onMount(() => {
    renderer.setTerminalTitle(APP_NAME)
  })

  return (
    <KeymapProvider keymap={keymap}>
      <DialogProvider>
        <Toaster position="top-right" />

        <box height="100%" width="100%" gap={0} padding={0} margin={0} flexDirection="column">
          <box height="100%" width="100%" flexGrow={0.95} gap={0} flexDirection="row">
            <SideBar
              height="100%"
              border={true}
              borderColor={'#fff'}
              borderStyle="rounded"
              flexGrow={0.3}
            />
            <MainView
              height="100%"
              border={true}
              borderColor={'#fff'}
              borderStyle="rounded"
              flexGrow={1} 
            />
          </box>
          <StatusBar
            border={true}
            borderColor={'#fff'}
            borderStyle="rounded" 
            flexGrow={0.05} 
          />
        </box>
      </DialogProvider>
    </KeymapProvider>
  );
}
