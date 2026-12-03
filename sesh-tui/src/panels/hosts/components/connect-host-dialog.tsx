import { colors, type Host } from "@/types";
import type { PromptContext } from "@tuiparts/dialog/solid";
import { useHostDisplay } from "../utils/host-display";
import { MaskedInput } from "./masked-input";

export interface ConnectHostResult {
  passphrase: string;
}

interface ConnectHostDialogProps {
  ctx: PromptContext<ConnectHostResult>;
  host: Host;
}

export function ConnectHostDialog(props: ConnectHostDialogProps) {
  const hostDisplay = useHostDisplay(() => props.host);

  return (
    <box flexDirection="column" gap={1}>
      <text fg={colors.blue}>
        <strong>Connect to {hostDisplay.name()}</strong>
      </text>
      <text fg={colors.muted}>{hostDisplay.detail()}</text>

      <box flexDirection="column">
        <text fg={colors.foreground}>Passphrase (optional)</text>
        <MaskedInput
          id={`connect-${props.host.name}-passphrase`}
          placeholder="leave blank to use your SSH agent"
          onSubmit={(passphrase) => props.ctx.resolve({ passphrase })}
        />
      </box>

      <box flexDirection="row" justifyContent="space-between">
        <text fg={colors.dim}>Esc cancel</text>
        <text fg={colors.green}>Enter connect</text>
      </box>
    </box>
  );
}
