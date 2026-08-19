import type { Host } from "@/types";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandResult, CommandRunner } from "./types";

function processEnvironment(
  overrides: Record<string, string> = {},
): Record<string, string> {
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  return { ...environment, ...overrides };
}

export const runCommand: CommandRunner = async (
  command,
  environment = {},
): Promise<CommandResult> => {
  const process = Bun.spawn(command, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: processEnvironment(environment),
  });
  const stdout = new Response(process.stdout).text();
  const stderr = new Response(process.stderr).text();
  const [exitCode, output, errorOutput] = await Promise.all([
    process.exited,
    stdout,
    stderr,
  ]);
  return { stdout: output, stderr: errorOutput, exitCode };
};

export function sshOptions(
  hasPassphrase: boolean,
  controlPath?: string,
): string[] {
  return [
    "-o",
    `BatchMode=${hasPassphrase ? "no" : "yes"}`,
    "-o",
    "ConnectTimeout=10",
    ...(controlPath
      ? [
          "-o",
          "ControlMaster=auto",
          "-o",
          "ControlPersist=60",
          "-o",
          `ControlPath=${controlPath}`,
        ]
      : []),
  ];
}

export async function withAskpass<T>(
  passphrase: string | undefined,
  callback: (environment: Record<string, string>) => Promise<T>,
): Promise<T> {
  if (!passphrase) return callback({});

  const directory = await mkdtemp(join(tmpdir(), "sesh-askpass-"));
  const helper = join(directory, "askpass.sh");
  await Bun.write(helper, '#!/bin/sh\nprintf "%s\\n" "$SESH_SSH_PASSPHRASE"\n');
  await chmod(helper, 0o700);

  try {
    return await callback({
      DISPLAY: process.env.DISPLAY || "sesh:0",
      SSH_ASKPASS: helper,
      SSH_ASKPASS_REQUIRE: "force",
      SESH_SSH_PASSPHRASE: passphrase,
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function commandError(command: string[], result: CommandResult): Error {
  const detail = result.stderr.trim() || result.stdout.trim();
  return new Error(
    `${command[0]} exited with status ${result.exitCode}${detail ? `: ${detail}` : ""}`,
  );
}

export async function testSshConnection(
  host: Host,
  passphrase?: string,
  runner: CommandRunner = runCommand,
): Promise<void> {
  if (host.kind !== "ssh") return;

  await withAskpass(passphrase, async (environment) => {
    const command = [
      "ssh",
      ...sshOptions(Boolean(passphrase)),
      host.name,
      "true",
    ];
    const result = await runner(command, environment);
    if (result.exitCode !== 0) throw commandError(command, result);
  });
}
