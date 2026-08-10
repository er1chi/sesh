// rough implementation of a few methods from official opencode-cli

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

export type OpencodeSessionSummary = typeof openCodeSessionSummary.infer;

export interface IOpencode {
  listSessions(): Promise<OpencodeSessionSummary[]>;
  exportSession(sessionId: string): Promise<string>;
}

export class OpencodeUnavailableError extends Error {
  constructor(message = "OpenCode is not available") {
    super(message);
    this.name = "OpencodeUnavailableError";
  }
}

export class Opencode implements IOpencode {
  constructor(private readonly runner: CommandRunner) {}

  async listSessions(): Promise<OpencodeSessionSummary[]> {
    const output = await this.execute([
      "opencode",
      "session",
      "list",
      "--format",
      "json",
    ]);
    return this.parseSessions(output);
  }

  exportSession(sessionId: string): Promise<string> {
    return this.execute(["opencode", "export", sessionId]);
  }

  private async execute(command: string[]): Promise<string> {
    let result: CommandResult;
    try {
      result = await this.runner(command);
    } catch (cause) {
      if (this.isUnavailableCause(cause)) {
        throw new OpencodeUnavailableError();
      }
      throw cause;
    }

    if (result.exitCode === 127) throw new OpencodeUnavailableError();
    if (result.exitCode !== 0) {
      const detail = result.stderr.trim() || result.stdout.trim();
      throw new Error(
        `${command[0]} exited with status ${result.exitCode}${detail ? `: ${detail}` : ""}`,
      );
    }
    return result.stdout;
  }

  private parseSessions(output: string): OpencodeSessionSummary[] {
    let value: unknown;
    try {
      value = JSON.parse(output);
    } catch {
      throw new Error("OpenCode returned invalid session JSON");
    }

    if (!Array.isArray(value)) {
      throw new Error("OpenCode session list did not return an array");
    }
    return value.map((session, index) => this.parseSession(session, index));
  }

  private parseSession(value: unknown, index: number): OpencodeSessionSummary {
    const session = openCodeSessionSummary(value);
    if (session instanceof type.errors) {
      throw new Error(`Invalid OpenCode session at index ${index}`);
    }
    return session;
  }

  private isUnavailableCause(cause: unknown): boolean {
    return (
      typeof cause === "object" &&
      cause !== null &&
      "code" in cause &&
      cause.code === "ENOENT"
    );
  }
}
