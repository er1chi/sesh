import { Opencode } from "@/lib/opencode/opencode";
import type { Host } from "@/types";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  traceLocations,
  type CommandRunner,
  type FileTraceLocation,
  type TraceLocation,
  type TraceSyncOptions,
  type TraceSyncResult,
} from "./types";
import { OpencodeSync } from "./opencode/opencode";
import { traceStoreCoordinator } from "./trace-store-coordinator";
import { commandError, runCommand, sshOptions, withAskpass } from "./utils";

export interface TracesOptions {
  home?: string;
  mirrorRoot?: string;
  runner?: CommandRunner;
}

export interface ITraces {
  syncHost(host: Host, options?: TraceSyncOptions): Promise<TraceSyncResult>;
}

export class Traces implements ITraces {
  private readonly home: string;
  private readonly mirrorRoot: string;
  private readonly runner: CommandRunner;

  constructor(options: TracesOptions = {}) {
    this.home = options.home ?? homedir();
    this.mirrorRoot =
      options.mirrorRoot ?? join(options.home ?? homedir(), ".sesh");
    this.runner = options.runner ?? runCommand;
  }

  syncHost(
    host: Host,
    options: TraceSyncOptions = {},
  ): Promise<TraceSyncResult> {
    return traceStoreCoordinator.mutate(() =>
      this.syncHostUnlocked(host, options),
    );
  }

  private async syncHostUnlocked(
    host: Host,
    options: TraceSyncOptions,
  ): Promise<TraceSyncResult> {
    const destination = join(this.mirrorRoot, this.hostDirectory(host));
    await mkdir(destination, { recursive: true });

    return withAskpass(options.passphrase, (environment) =>
      this.withSshMultiplexing(host, environment, async (controlPath) => {
        const hasPassphrase = Boolean(options.passphrase);
        const available =
          host.kind === "local"
            ? await this.availableLocalLocations()
            : await this.availableRemoteLocations(
                host,
                environment,
                hasPassphrase,
                controlPath,
              );
        const locationResults = await Promise.allSettled(
          traceLocations.map((location) =>
            this.syncLocation(
              host,
              location,
              available,
              environment,
              hasPassphrase,
              controlPath,
            ),
          ),
        );
        const failures = locationResults.flatMap((result) =>
          result.status === "rejected" ? [result.reason] : [],
        );
        if (failures.length === 1) throw failures[0];
        if (failures.length > 1) {
          throw new AggregateError(
            failures,
            `Failed to synchronize ${failures.length} trace locations`,
          );
        }
        const syncedLocations = locationResults.flatMap((result) =>
          result.status === "fulfilled" && result.value ? [result.value] : [],
        );

        const openCodeResult = await new OpencodeSync({
          hostRoot: destination,
          client: new Opencode(
            this.opencodeRunner(host, environment, hasPassphrase, controlPath),
          ),
        }).sync();
        if (
          openCodeResult.status === "synced" ||
          openCodeResult.status === "unchanged"
        ) {
          syncedLocations.push({ agent: "opencode", name: "sessions" });
        }

        return { host, destination, syncedLocations };
      }),
    );
  }

  private async syncLocation(
    host: Host,
    location: FileTraceLocation,
    available: Set<string>,
    environment: Record<string, string>,
    hasPassphrase: boolean,
    controlPath?: string,
  ): Promise<TraceLocation | undefined> {
    const locationDestination = this.destinationFor(host, location);
    if (!available.has(location.source)) {
      await rm(locationDestination, { recursive: true, force: true });
      return undefined;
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
        this.shellCommand(["ssh", ...sshOptions(hasPassphrase, controlPath)]),
      );
    }
    command.push(source, `${locationDestination}/`);

    const result = await this.runner(command, environment);
    if (result.exitCode !== 0) throw commandError(command, result);
    return location;
  }

  private opencodeRunner(
    host: Host,
    environment: Record<string, string>,
    hasPassphrase: boolean,
    controlPath?: string,
  ): CommandRunner {
    if (host.kind === "local") {
      return (command) => this.runner(command, environment);
    }

    return (command) =>
      this.runner(
        [
          "ssh",
          ...sshOptions(hasPassphrase, controlPath),
          host.name,
          `exec "$SHELL" -lic ${this.shellQuote(
            command.map((part) => this.shellQuote(part)).join(" "),
          )}`,
        ],
        environment,
      );
  }

  private async withSshMultiplexing<T>(
    host: Host,
    environment: Record<string, string>,
    operation: (controlPath?: string) => Promise<T>,
  ): Promise<T> {
    if (host.kind === "local") return operation();

    const directory = await mkdtemp(join(tmpdir(), "sesh-ssh-"));
    const controlPath = join(directory, "control");
    try {
      return await operation(controlPath);
    } finally {
      await this.runner(
        ["ssh", "-S", controlPath, "-O", "exit", host.name],
        environment,
      ).catch(() => undefined);
      await rm(directory, { recursive: true, force: true });
    }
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
    controlPath?: string,
  ): Promise<Set<string>> {
    const paths = traceLocations.map((location) => location.source);
    const commandText = `for path in ${paths.map((path) => this.shellQuote(path)).join(" ")}; do if [ -d "$HOME/$path" ]; then printf '%s\\n' "$path"; fi; done`;
    const command = [
      "ssh",
      ...sshOptions(hasPassphrase, controlPath),
      host.name,
      commandText,
    ];
    const result = await this.runner(command, environment);
    if (result.exitCode !== 0) throw commandError(command, result);
    return new Set(result.stdout.split(/\r?\n/).filter(Boolean));
  }

  private shellCommand(command: string[]): string {
    return command.map((part) => this.shellQuote(part)).join(" ");
  }

  private shellQuote(value: string): string {
    return `'${value.replaceAll("'", `'"'"'`)}'`;
  }
}
