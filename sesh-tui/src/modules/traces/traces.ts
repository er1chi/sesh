import { OpenCodeCli } from "@/lib/opencode/opencode";
import type { Host } from "@/types";
import { chmod, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CommandResult,
  CommandRunner,
  FileTraceLocation,
  TraceLocation,
  TraceSyncOptions,
  TraceSyncResult,
} from "./types";
import { syncOpenCode } from "./opencode/opencode";
import {
  connectSshCommandClient,
  type SshCommandClient,
} from "./ssh2-command-client";

const traceLocations: FileTraceLocation[] = [
  {
    agent: "pi",
    name: "sessions",
    source: ".pi/agent/sessions",
    includes: ["*/", "*.jsonl"],
  },
  {
    agent: "claude",
    name: "projects",
    source: ".claude/projects",
    includes: ["*/", "*.jsonl"],
  },
  {
    agent: "codex",
    name: "sessions",
    source: ".codex/sessions",
    includes: ["*/", "*.jsonl"],
  },
  {
    agent: "codex",
    name: "archived-sessions",
    source: ".codex/archived_sessions",
    includes: ["*/", "*.jsonl"],
  },
  {
    agent: "cursor",
    name: "projects",
    source: ".cursor/projects",
    includes: ["*/", "*/agent-transcripts/*.jsonl"],
  },
  {
    agent: "gemini",
    name: "tmp",
    source: ".gemini/tmp",
    includes: ["*/", "*/chats/*.json"],
  },
];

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

function sshOptions(hasPassphrase: boolean): string[] {
  return [
    "-o",
    `BatchMode=${hasPassphrase ? "no" : "yes"}`,
    "-o",
    "ConnectTimeout=10",
  ];
}

async function withAskpass<T>(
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

function commandError(command: string[], result: CommandResult): Error {
  const detail = result.stderr.trim() || result.stdout.trim();
  return new Error(
    `${command[0]} exited with status ${result.exitCode}${detail ? `: ${detail}` : ""}`,
  );
}

export type SshCommandClientFactory = (
  host: Host,
  passphrase?: string,
) => Promise<SshCommandClient>;

export interface TracesOptions {
  home?: string;
  mirrorRoot?: string;
  runner?: CommandRunner;
  sshCommandClientFactory?: SshCommandClientFactory;
}

export interface ITraces {
  syncHost(host: Host, options?: TraceSyncOptions): Promise<TraceSyncResult>;
}

export class Traces implements ITraces {
  private readonly home: string;
  private readonly mirrorRoot: string;
  private readonly runner: CommandRunner;
  private readonly sshCommandClientFactory: SshCommandClientFactory;

  constructor(options: TracesOptions = {}) {
    this.home = options.home ?? homedir();
    this.mirrorRoot =
      options.mirrorRoot ?? join(options.home ?? homedir(), ".sesh");
    this.runner = options.runner ?? runCommand;
    this.sshCommandClientFactory =
      options.sshCommandClientFactory ?? connectSshCommandClient;
  }

  async syncHost(
    host: Host,
    options: TraceSyncOptions = {},
  ): Promise<TraceSyncResult> {
    const destination = join(this.mirrorRoot, this.hostDirectory(host));
    await mkdir(destination, { recursive: true });

    return withAskpass(options.passphrase, async (environment) => {
      const available =
        host.kind === "local"
          ? await this.availableLocalLocations()
          : await this.availableRemoteLocations(
              host,
              environment,
              Boolean(options.passphrase),
            );
      const syncedLocations: TraceLocation[] = [];

      for (const location of traceLocations) {
        const locationDestination = this.destinationFor(host, location);
        if (!available.has(location.source)) {
          await rm(locationDestination, { recursive: true, force: true });
          continue;
        }

        await mkdir(locationDestination, { recursive: true });
        const source =
          host.kind === "local"
            ? `${join(this.home, location.source)}/`
            : `${host.name}:~/${location.source}/`;
        const command = [
          "rsync",
          "-a",
          "--delete",
          "--delete-excluded",
          "--partial-dir=.rsync-partial",
          "--delay-updates",
          ...location.includes.map((pattern) => `--include=${pattern}`),
          "--exclude=*",
        ];
        if (host.kind === "ssh") {
          command.push(
            "--compress",
            "-e",
            `ssh ${sshOptions(Boolean(options.passphrase)).join(" ")}`,
          );
        }
        command.push(source, `${locationDestination}/`);

        const result = await this.runner(command, environment);
        if (result.exitCode !== 0) throw commandError(command, result);
        syncedLocations.push(location);
      }

      const sshCommandClient =
        host.kind === "ssh"
          ? await this.sshCommandClientFactory(host, options.passphrase)
          : undefined;
      try {
        const openCodeResult = await syncOpenCode({
          hostRoot: destination,
          client: new OpenCodeCli((command) =>
            sshCommandClient
              ? sshCommandClient.run(command)
              : this.runner(command, environment),
          ),
        });
        if (
          openCodeResult.status === "synced" ||
          openCodeResult.status === "unchanged"
        ) {
          syncedLocations.push({ agent: "opencode", name: "sessions" });
        }
      } finally {
        await sshCommandClient?.close();
      }

      return { host, destination, syncedLocations };
    });
  }

  private hostDirectory(host: Host): string {
    return host.kind === "local" ? "local" : encodeURIComponent(host.name);
  }

  private destinationFor(host: Host, location: TraceLocation): string {
    return join(
      this.mirrorRoot,
      this.hostDirectory(host),
      location.agent,
      location.name,
    );
  }

  private async availableLocalLocations(): Promise<Set<string>> {
    const available = await Promise.all(
      traceLocations.map(async (location) => {
        try {
          return (await stat(join(this.home, location.source))).isDirectory()
            ? location.source
            : undefined;
        } catch {
          return undefined;
        }
      }),
    );
    return new Set(available.filter((path): path is string => Boolean(path)));
  }

  private async availableRemoteLocations(
    host: Host,
    environment: Record<string, string>,
    hasPassphrase: boolean,
  ): Promise<Set<string>> {
    const paths = traceLocations.map((location) => location.source);
    const commandText = `for path in ${paths.map((path) => this.shellQuote(path)).join(" ")}; do if [ -d "$HOME/$path" ]; then printf '%s\\n' "$path"; fi; done`;
    const command = [
      "ssh",
      ...sshOptions(hasPassphrase),
      host.name,
      commandText,
    ];
    const result = await this.runner(command, environment);
    if (result.exitCode !== 0) throw commandError(command, result);
    return new Set(result.stdout.split(/\r?\n/).filter(Boolean));
  }

  private shellQuote(value: string): string {
    return `'${value.replaceAll("'", `'"'"'`)}'`;
  }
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
