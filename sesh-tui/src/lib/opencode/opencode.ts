export interface OpenCodeCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export type OpenCodeCommandRunner = (
  command: string[],
) => Promise<OpenCodeCommandResult>;

export interface OpenCodeSessionSummary {
  id: string;
  directory: string;
  updated: number;
}

export interface OpenCodeClient {
  listSessions(): Promise<OpenCodeSessionSummary[]>;
  exportSession(sessionId: string): Promise<string>;
}

type JsonRecord = Record<string, unknown>;

export class OpenCodeUnavailableError extends Error {
  constructor(message = "OpenCode is not available") {
    super(message);
    this.name = "OpenCodeUnavailableError";
  }
}

export class OpenCodeCli implements OpenCodeClient {
  constructor(private readonly runner: OpenCodeCommandRunner) {}

  listSessions(): Promise<OpenCodeSessionSummary[]> {
    return this.sessionList(["--format", "json"]);
  }

  async exportSession(sessionId: string): Promise<string> {
    const output = await this.run(["opencode", "export", sessionId]);
    try {
      JSON.parse(output);
    } catch {
      // If an export outputs bad json, just ignore it
    }
    return output;
  }

  private async sessionList(
    arguments_: string[],
  ): Promise<OpenCodeSessionSummary[]> {
    return this.parseSessions(
      await this.run(["opencode", "session", "list", ...arguments_]),
    );
  }

  private async run(command: string[]): Promise<string> {
    let result: OpenCodeCommandResult;
    try {
      result = await this.runner(command);
    } catch (cause) {
      if (this.unavailableCause(cause)) throw new OpenCodeUnavailableError();
      throw cause;
    }

    if (result.exitCode === 127) throw new OpenCodeUnavailableError();
    if (result.exitCode !== 0) {
      const detail = result.stderr.trim() || result.stdout.trim();
      throw new Error(
        `${command[0]} exited with status ${result.exitCode}${detail ? `: ${detail}` : ""}`,
      );
    }
    return result.stdout;
  }

  private isRecord(value: unknown): value is JsonRecord {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  private parseSession(
    value: unknown,
    index: number,
  ): OpenCodeSessionSummary {
    if (!this.isRecord(value)) {
      throw new Error(`Invalid OpenCode session at index ${index}`);
    }

    const { id, directory, updated } = value;
    if (
      typeof id !== "string" ||
      id.length === 0 ||
      typeof directory !== "string" ||
      directory.length === 0 ||
      typeof updated !== "number" ||
      !Number.isSafeInteger(updated) ||
      updated < 0
    ) {
      throw new Error(`Invalid OpenCode session at index ${index}`);
    }

    return { id, directory, updated };
  }

  private parseSessions(output: string): OpenCodeSessionSummary[] {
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

  private unavailableCause(cause: unknown): boolean {
    return (
      typeof cause === "object" &&
      cause !== null &&
      "code" in cause &&
      cause.code === "ENOENT"
    );
  }
}
