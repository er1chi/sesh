// rough implementation of a few methods from official opencode-cli
import { decodeJson, type JsonValue } from "@/utils/json";
import { type } from "arktype";

interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

type CommandRunner = (command: string[]) => Promise<CommandResult>;

const openCodeSessionSummary = type({
  id: "string > 0",
  directory: "string > 0",
  updated: "number.integer & number.safe >= 0",
  "+": "delete",
});
const openCodeSessionPage = type({
  data: type({
    id: "string > 0",
    location: { directory: "string > 0", "+": "ignore" },
    time: { updated: "number.integer & number.safe >= 0", "+": "ignore" },
    "+": "ignore",
  }).array(),
  cursor: { "next?": "string > 0 | null", "+": "ignore" },
  "+": "ignore",
});
const unavailableCause = type({
  code: "'ENOENT'",
  "+": "ignore",
});

export type OpencodeSessionSummary = typeof openCodeSessionSummary.infer;

export class OpencodeUnavailableError extends Error {
  constructor(message = "OpenCode is not available") {
    super(message);
    this.name = "OpencodeUnavailableError";
  }
}

export interface IOpencode {
  listSessions(): Promise<OpencodeSessionSummary[]>;
  exportSession(sessionId: string): Promise<string>;
}

export class Opencode implements IOpencode {
  private version: Promise<boolean> | undefined;

  constructor(private readonly runner: CommandRunner) {}

  async listSessions(): Promise<OpencodeSessionSummary[]> {
    if (await this.isV2()) return this.listV2Sessions();
    const output = await this.execute([
      "opencode",
      "session",
      "list",
      "--format",
      "json",
    ]);
    return this.parseSessions(output);
  }

  async exportSession(sessionId: string): Promise<string> {
    const command = (await this.isV2())
      ? ["opencode", "session", "export", sessionId]
      : ["opencode", "export", sessionId];
    const output = await this.execute(command);
    if (decodeJson(output) === undefined) {
      throw new Error("OpenCode returned invalid export JSON");
    }
    return output;
  }

  private isV2(): Promise<boolean> {
    this.version ??= this.execute(["opencode", "--version"]).then((output) => {
      const version = /^(?:opencode\s+)?v?(\d+)\./i.exec(output.trim());
      if (!version) throw new Error("Could not determine the OpenCode version");
      return Number(version[1]) >= 2;
    });
    return this.version;
  }

  private async listV2Sessions(): Promise<OpencodeSessionSummary[]> {
    const sessions: OpencodeSessionSummary[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const query = new URLSearchParams({ limit: "1000" });
      if (cursor) query.set("cursor", cursor);
      const command = ["opencode", "api", "get", `/api/session?${query}`];
      const page = openCodeSessionPage(decodeJson(await this.execute(command)));
      if (page instanceof type.errors) {
        throw new Error("OpenCode returned an invalid session page");
      }
      sessions.push(
        ...page.data.map((session) => ({
          id: session.id,
          directory: session.location.directory,
          updated: session.time.updated,
        })),
      );
      cursor = page.cursor.next ?? undefined;
      if (cursor && cursors.has(cursor)) {
        throw new Error("OpenCode returned a repeated session cursor");
      }
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return sessions;
  }

  private async execute(command: string[]): Promise<string> {
    let result: CommandResult;
    try {
      // OpenCode can exit before piped stdout flushes. Capture on the host so
      // large JSON responses remain complete for both local and SSH runners.
      result = await this.runner([
        "sh",
        "-c",
        'umask 077; output=$(mktemp) || exit 1; trap \'rm -f "$output"\' EXIT; "$@" > "$output"; status=$?; cat "$output" || exit; exit "$status"',
        "sesh-opencode",
        ...command,
      ]);
    } catch (cause) {
      if (this.isUnavailableCause(cause)) {
        throw new OpencodeUnavailableError();
      }
      throw cause;
    }

    if (result.exitCode === 127) throw new OpencodeUnavailableError();
    if (result.exitCode !== 0) {
      const detail = result.stderr.trim() || result.stdout.trim();
      if (detail.includes("incompatible health protocol")) {
        throw new Error(
          "OpenCode service is incompatible. Run 'opencode service restart' on this host.",
        );
      }
      throw new Error(
        `${command[0]} exited with status ${result.exitCode}${detail ? `: ${detail}` : ""}`,
      );
    }
    return result.stdout;
  }

  private parseSessions(output: string): OpencodeSessionSummary[] {
    const value = decodeJson(output);
    if (value === undefined) {
      throw new Error("OpenCode returned invalid session JSON");
    }
    if (!Array.isArray(value)) {
      throw new Error("OpenCode session list did not return an array");
    }
    return value.map((session, index) => this.parseSession(session, index));
  }

  private parseSession(
    value: JsonValue,
    index: number,
  ): OpencodeSessionSummary {
    const session = openCodeSessionSummary(value);
    if (session instanceof type.errors) {
      throw new Error(`Invalid OpenCode session at index ${index}`);
    }
    return session;
  }

  private isUnavailableCause(cause: unknown): boolean {
    return unavailableCause.allows(cause);
  }
}
