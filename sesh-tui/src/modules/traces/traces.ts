import { OpenCodeCli } from "@/lib/opencode/opencode";
import type { Host } from "@/types";
import { mkdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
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
import { commandError, runCommand, sshOptions, withAskpass } from "./utils";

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
