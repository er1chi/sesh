import { createHash } from "node:crypto";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, normalize, sep } from "node:path";

const SCHEMA_VERSION = "sesh.session.v1" as const;

type JsonRecord = Record<string, unknown>;
type IngestAgent = "pi" | "codex";

export type NormalizedEventKind =
  | "system"
  | "user"
  | "assistant"
  | "tool_call"
  | "tool_result";

export interface NormalizedAttachment {
  mime_type?: string;
  data: string;
}

export interface NormalizedEvent {
  sequence: number;
  kind: NormalizedEventKind;
  timestamp?: string;
  source_id?: string;
  content?: string;
  channel?: "analysis" | "final";
  model?: string;
  call_id?: string;
  name?: string;
  arguments?: unknown;
  exit_code?: number;
  error?: boolean;
  attachments?: NormalizedAttachment[];
  extras?: Record<string, unknown>;
}

export interface NormalizedSession {
  schema_version: typeof SCHEMA_VERSION;
  session_id: string;
  source: {
    path: string;
    format: IngestAgent;
    version?: string;
    sha256: string;
  };
  task: {
    prompt: string;
    repository?: string;
    revision?: string;
    working_directory?: string;
  };
  events: NormalizedEvent[];
  outcome: {
    status: "completed" | "failed" | "aborted" | "truncated";
    reward?: number;
    reward_source?: string;
  };
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cached_input_tokens?: number;
    cache_write_input_tokens?: number;
    reasoning_output_tokens?: number;
    total_tokens?: number;
    cost?: number;
  };
  metadata: {
    started_at?: string;
    finished_at?: string;
    agent: IngestAgent;
    agent_version?: string;
    model?: string;
    provider?: string;
    tools?: unknown[];
  };
}

export interface IngestError {
  path: string;
  message: string;
}

export interface IngestResult {
  outputPath: string;
  written: number;
  skipped: number;
  errors: IngestError[];
}

export interface IngestOptions {
  root?: string;
  outputPath?: string;
}

export interface I_Ingest {
  ingest(outputPath?: string): Promise<IngestResult>;
  normalizePi(content: string, sourcePath?: string): NormalizedSession;
  normalizeCodex(content: string, sourcePath?: string): NormalizedSession;
}

export class Ingest implements I_Ingest {
  private readonly root: string;
  private readonly outputPath: string;

  constructor(options: IngestOptions = {}) {
    this.root = options.root ?? join(homedir(), ".sesh");
    this.outputPath = options.outputPath ?? join(this.root, "sessions.jsonl");
  }

  async ingest(outputPath = this.outputPath): Promise<IngestResult> {
    const paths = await this.tracePaths(this.root);
    const temporaryPath = `${outputPath}.${process.pid}.${Date.now()}.tmp`;
    const errors: IngestError[] = [];
    let written = 0;
    let skipped = 0;

    await mkdir(dirname(outputPath), { recursive: true });
    const sink = Bun.file(temporaryPath).writer();
    let sinkOpen = true;

    try {
      for (const path of paths) {
        const agent = this.agentFromPath(path);
        if (!agent) continue;

        try {
          const content = await Bun.file(path).text();
          const session =
            agent === "pi"
              ? this.normalizePi(content, path)
              : this.normalizeCodex(content, path);
          sink.write(`${JSON.stringify(session)}\n`);
          written++;
        } catch (cause) {
          skipped++;
          errors.push({
            path,
            message: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }

      await sink.end();
      sinkOpen = false;
      await rename(temporaryPath, outputPath);
    } catch (cause) {
      if (sinkOpen) await Promise.resolve(sink.end()).catch(() => {});
      await rm(temporaryPath, { force: true });
      throw cause;
    }

    return { outputPath, written, skipped, errors };
  }

  normalizePi(content: string, sourcePath = ""): NormalizedSession {
    const allRecords = this.parseJsonLines(content, sourcePath || "Pi trace");
    const header = allRecords.find((record) => record.type === "session");
    if (!header) throw new Error("Pi trace is missing its session record");

    const sessionId = this.firstString(header.id);
    if (!sessionId) throw new Error("Pi session record is missing an id");

    const records = [header, ...this.piActiveBranch(allRecords)];
    const events: Omit<NormalizedEvent, "sequence">[] = [];
    let model = "";
    let provider = "";
    let finalStopReason = "";
    const usage = {
      input_tokens: 0,
      output_tokens: 0,
      cached_input_tokens: 0,
      cache_write_input_tokens: 0,
      total_tokens: 0,
      cost: 0,
    };
    let hasUsage = false;

    for (const record of records) {
      if (record.type === "model_change") {
        model = this.firstString(record.modelId) ?? model;
        provider = this.firstString(record.provider) ?? provider;
        continue;
      }

      if (record.type === "compaction") {
        const summary = this.firstString(record.summary);
        if (summary) {
          events.push({
            kind: "system",
            name: "compaction",
            content: summary,
            timestamp: this.timestamp(record.timestamp),
            source_id: this.firstString(record.id),
          });
        }
        continue;
      }

      if (record.type === "custom_message") {
        const customContent = this.firstString(record.content);
        if (customContent) {
          events.push({
            kind: "system",
            name: this.firstString(record.customType) ?? "custom_message",
            content: customContent,
            timestamp: this.timestamp(record.timestamp),
            source_id: this.firstString(record.id),
          });
        }
        continue;
      }

      if (record.type !== "message") continue;
      const message = this.record(record.message);
      if (!message) continue;

      const role = this.firstString(message.role);
      const timestamp =
        this.timestamp(message.timestamp) ?? this.timestamp(record.timestamp);
      const sourceId = this.firstString(record.id);
      const parts = Array.isArray(message.content) ? message.content : [];

      if (role === "user") {
        const normalized = this.textAndAttachments(parts);
        if (normalized.text || normalized.attachments.length > 0) {
          events.push({
            kind: "user",
            content: normalized.text || undefined,
            attachments: normalized.attachments.length
              ? normalized.attachments
              : undefined,
            timestamp,
            source_id: sourceId,
          });
        }
        continue;
      }

      if (role === "toolResult") {
        const normalized = this.textAndAttachments(parts);
        const details = this.record(message.details);
        events.push({
          kind: "tool_result",
          call_id: this.firstString(message.toolCallId),
          name: this.firstString(message.toolName),
          content: normalized.text || undefined,
          attachments: normalized.attachments.length
            ? normalized.attachments
            : undefined,
          exit_code: this.firstNumber(details?.exitCode, details?.exit_code),
          error:
            typeof message.isError === "boolean" ? message.isError : undefined,
          timestamp,
          source_id: sourceId,
        });
        continue;
      }

      if (role !== "assistant") continue;
      model = this.firstString(message.model, message.responseModel) ?? model;
      provider = this.firstString(message.provider) ?? provider;
      finalStopReason = this.firstString(message.stopReason) ?? finalStopReason;
      if (this.addPiUsage(usage, message.usage)) hasUsage = true;

      for (const partValue of parts) {
        const part = this.record(partValue);
        if (!part) continue;
        if (part.type === "thinking") {
          const thinking = this.firstString(part.thinking);
          if (thinking) {
            events.push({
              kind: "assistant",
              channel: "analysis",
              content: thinking,
              model: model || undefined,
              timestamp,
              source_id: sourceId,
            });
          }
        } else if (part.type === "text") {
          const text = this.firstString(part.text);
          if (text) {
            events.push({
              kind: "assistant",
              channel: "final",
              content: text,
              model: model || undefined,
              timestamp,
              source_id: sourceId,
            });
          }
        } else if (part.type === "toolCall") {
          events.push({
            kind: "tool_call",
            call_id: this.firstString(part.id),
            name: this.firstString(part.name),
            arguments: part.arguments,
            model: model || undefined,
            timestamp,
            source_id: sourceId,
          });
        }
      }
    }

    const sequencedEvents = this.sequence(events);
    const timestamps = records
      .map((record) => this.timestamp(record.timestamp))
      .filter((value): value is string => Boolean(value));

    return {
      schema_version: SCHEMA_VERSION,
      session_id: sessionId,
      source: {
        path: sourcePath,
        format: "pi",
        version: this.version(header.version),
        sha256: this.sha256(content),
      },
      task: {
        prompt: this.firstEventContent(sequencedEvents, "user"),
        working_directory: this.firstString(header.cwd),
      },
      events: sequencedEvents,
      outcome: { status: this.piOutcome(finalStopReason) },
      usage: hasUsage ? usage : undefined,
      metadata: {
        started_at: this.timestamp(header.timestamp) ?? timestamps[0],
        finished_at: timestamps.at(-1),
        agent: "pi",
        agent_version: this.version(header.version),
        model: model || undefined,
        provider: provider || undefined,
      },
    };
  }

  normalizeCodex(content: string, sourcePath = ""): NormalizedSession {
    const records = this.parseJsonLines(content, sourcePath || "Codex trace");
    const metadataRecords = records.filter(
      (record) => record.type === "session_meta",
    );
    const initialMetadata = this.record(metadataRecords[0]?.payload);
    const metadata = this.record(metadataRecords.at(-1)?.payload);
    if (!initialMetadata || !metadata)
      throw new Error("Codex trace is missing its session metadata");

    const sessionId = this.firstString(metadata.id, metadata.session_id);
    if (!sessionId) throw new Error("Codex session metadata is missing an id");

    const events: Omit<NormalizedEvent, "sequence">[] = [];
    let model = "";
    let outcome: NormalizedSession["outcome"]["status"] = "truncated";
    let usage: NormalizedSession["usage"];
    let taskPrompt = "";
    const toolNames = new Map<string, string>();

    for (const record of records) {
      const payload = this.record(record.payload);
      if (!payload) continue;

      if (record.type === "turn_context") {
        model = this.firstString(payload.model) ?? model;
        continue;
      }

      if (record.type === "event_msg") {
        const eventType = this.firstString(payload.type);
        if (eventType === "user_message" && !taskPrompt) {
          taskPrompt = this.firstString(payload.message) ?? "";
        } else if (eventType === "task_started") {
          outcome = "truncated";
        } else if (eventType === "token_count") {
          usage = this.codexUsage(payload.info) ?? usage;
        } else if (eventType === "task_complete") {
          outcome = "completed";
        } else if (
          eventType === "turn_aborted" ||
          eventType === "task_aborted"
        ) {
          outcome = "aborted";
        } else if (
          eventType === "error" ||
          eventType === "stream_error" ||
          eventType === "task_failed"
        ) {
          outcome = "failed";
        }
        continue;
      }

      if (record.type !== "response_item") continue;
      const timestamp = this.timestamp(record.timestamp);
      const sourceId = this.firstString(payload.id);
      const payloadType = this.firstString(payload.type);

      if (payloadType === "message") {
        const role = this.firstString(payload.role);
        const normalized = this.textAndAttachments(
          Array.isArray(payload.content) ? payload.content : [],
        );
        if (!normalized.text && normalized.attachments.length === 0) continue;

        const kind = this.codexMessageKind(role);
        if (!kind) continue;
        events.push({
          kind,
          content: normalized.text || undefined,
          attachments: normalized.attachments.length
            ? normalized.attachments
            : undefined,
          channel:
            kind === "assistant"
              ? payload.phase === "final_answer"
                ? "final"
                : undefined
              : undefined,
          model: kind === "assistant" && model ? model : undefined,
          timestamp,
          source_id: sourceId,
          extras:
            role === "developer" ? { source_role: "developer" } : undefined,
        });
        continue;
      }

      if (payloadType === "reasoning") {
        const reasoning = this.contentText(payload.summary);
        if (reasoning || payload.encrypted_content) {
          events.push({
            kind: "assistant",
            channel: "analysis",
            content: reasoning || undefined,
            model: model || undefined,
            timestamp,
            source_id: sourceId,
            extras: payload.encrypted_content
              ? { encrypted_content: payload.encrypted_content }
              : undefined,
          });
        }
        continue;
      }

      if (payloadType?.endsWith("_call") || payloadType === "function_call") {
        const rawArguments = payload.arguments ?? payload.input;
        const callId = this.firstString(payload.call_id, payload.id);
        const name = this.firstString(
          payload.name,
          payloadType.replace(/_call$/, ""),
        );
        if (callId && name) toolNames.set(callId, name);
        events.push({
          kind: "tool_call",
          call_id: callId,
          name,
          arguments: this.parseJsonValue(rawArguments),
          model: model || undefined,
          timestamp,
          source_id: sourceId,
          extras:
            typeof payload.status === "string"
              ? { status: payload.status }
              : undefined,
        });
        continue;
      }

      if (
        payloadType?.endsWith("_call_output") ||
        payloadType === "function_call_output"
      ) {
        const output = payload.output ?? payload.result;
        const callId = this.firstString(payload.call_id);
        events.push({
          kind: "tool_result",
          call_id: callId,
          name: callId ? toolNames.get(callId) : undefined,
          content: this.contentText(output) || this.jsonText(output),
          timestamp,
          source_id: sourceId,
        });
      }
    }

    const sequencedEvents = this.sequence(events);
    const timestamps = records
      .map((record) => this.timestamp(record.timestamp))
      .filter((value): value is string => Boolean(value));
    const git = this.record(metadata.git);

    return {
      schema_version: SCHEMA_VERSION,
      session_id: sessionId,
      source: {
        path: sourcePath,
        format: "codex",
        version: this.firstString(metadata.cli_version),
        sha256: this.sha256(content),
      },
      task: {
        prompt: taskPrompt || this.firstEventContent(sequencedEvents, "user"),
        repository: this.firstString(git?.repository_url),
        revision: this.firstString(git?.commit_hash),
        working_directory: this.firstString(metadata.cwd),
      },
      events: sequencedEvents,
      outcome: { status: outcome },
      usage,
      metadata: {
        started_at: this.timestamp(initialMetadata.timestamp) ?? timestamps[0],
        finished_at: timestamps.at(-1),
        agent: "codex",
        agent_version: this.firstString(metadata.cli_version),
        model: model || undefined,
        provider: this.firstString(metadata.model_provider),
        tools: Array.isArray(metadata.dynamic_tools)
          ? metadata.dynamic_tools
          : undefined,
      },
    };
  }

  private async tracePaths(root: string): Promise<string[]> {
    const paths: string[] = [];
    const visit = async (directory: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch (cause) {
        if (directory === root) throw cause;
        return;
      }

      await Promise.all(
        entries.map(async (entry) => {
          const path = join(directory, entry.name);
          if (entry.isDirectory()) await visit(path);
          else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
            paths.push(path);
          }
        }),
      );
    };

    await visit(root);
    return paths.sort();
  }

  private agentFromPath(path: string): IngestAgent | undefined {
    const parts = normalize(path).split(sep);
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index];
      const next = parts[index + 1];
      if (part === "pi" && next === "sessions") return "pi";
      if (
        part === "codex" &&
        (next === "sessions" || next === "archived-sessions")
      ) {
        return "codex";
      }
    }
    return undefined;
  }

  private parseJsonLines(content: string, source: string): JsonRecord[] {
    const records: JsonRecord[] = [];
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]?.trim();
      if (!line) continue;

      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        throw new Error(`${source} has invalid JSON at line ${index + 1}`);
      }
      const record = this.record(value);
      if (!record) {
        throw new Error(
          `${source} has a non-object record at line ${index + 1}`,
        );
      }
      records.push(record);
    }
    if (records.length === 0) throw new Error(`${source} is empty`);
    return records;
  }

  private piActiveBranch(records: JsonRecord[]): JsonRecord[] {
    const entries = records.filter(
      (record) => record.type !== "session" && this.firstString(record.id),
    );
    const byId = new Map(
      entries.map((entry) => [this.firstString(entry.id) as string, entry]),
    );
    const branch: JsonRecord[] = [];
    const visited = new Set<string>();
    let current = entries.at(-1);

    while (current) {
      const id = this.firstString(current.id);
      if (!id || visited.has(id)) break;
      visited.add(id);
      branch.push(current);
      const parentId = this.firstString(current.parentId);
      current = parentId ? byId.get(parentId) : undefined;
    }

    return branch.reverse();
  }

  private textAndAttachments(values: unknown[]): {
    text: string;
    attachments: NormalizedAttachment[];
  } {
    const texts: string[] = [];
    const attachments: NormalizedAttachment[] = [];
    for (const value of values) {
      const part = this.record(value);
      if (!part) continue;
      const text = this.firstString(
        part.text,
        part.input_text,
        part.output_text,
      );
      if (text) texts.push(text);
      if (part.type === "image" && typeof part.data === "string") {
        attachments.push({
          mime_type: this.firstString(part.mimeType, part.mime_type),
          data: part.data,
        });
      }
    }
    return { text: texts.join("\n"), attachments };
  }

  private contentText(value: unknown): string {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) {
      return value
        .map((part) => this.contentText(part))
        .filter(Boolean)
        .join("\n");
    }
    const record = this.record(value);
    if (!record) return "";
    return (
      this.firstString(
        record.text,
        record.input_text,
        record.output_text,
        record.message,
        record.reasoning,
      ) ?? this.contentText(record.content)
    );
  }

  private codexMessageKind(
    role: string | undefined,
  ): NormalizedEventKind | undefined {
    if (role === "developer" || role === "system") return "system";
    if (role === "user") return "user";
    if (role === "assistant") return "assistant";
    if (role === "tool") return "tool_result";
    return undefined;
  }

  private codexUsage(value: unknown): NormalizedSession["usage"] | undefined {
    const info = this.record(value);
    const total = this.record(info?.total_token_usage);
    if (!total) return undefined;
    return {
      input_tokens: this.firstNumber(total.input_tokens),
      output_tokens: this.firstNumber(total.output_tokens),
      cached_input_tokens: this.firstNumber(total.cached_input_tokens),
      cache_write_input_tokens: this.firstNumber(
        total.cache_write_input_tokens,
      ),
      reasoning_output_tokens: this.firstNumber(total.reasoning_output_tokens),
      total_tokens: this.firstNumber(total.total_tokens),
    };
  }

  private addPiUsage(
    target: {
      input_tokens: number;
      output_tokens: number;
      cached_input_tokens: number;
      cache_write_input_tokens: number;
      total_tokens: number;
      cost: number;
    },
    value: unknown,
  ): boolean {
    const usage = this.record(value);
    if (!usage) return false;
    target.input_tokens += this.firstNumber(usage.input) ?? 0;
    target.output_tokens += this.firstNumber(usage.output) ?? 0;
    target.cached_input_tokens += this.firstNumber(usage.cacheRead) ?? 0;
    target.cache_write_input_tokens += this.firstNumber(usage.cacheWrite) ?? 0;
    target.total_tokens += this.firstNumber(usage.totalTokens) ?? 0;
    target.cost += this.firstNumber(this.record(usage.cost)?.total) ?? 0;
    return true;
  }

  private piOutcome(
    stopReason: string,
  ): NormalizedSession["outcome"]["status"] {
    if (stopReason === "stop") return "completed";
    if (stopReason === "aborted") return "aborted";
    if (stopReason === "error") return "failed";
    return "truncated";
  }

  private sequence(
    events: Omit<NormalizedEvent, "sequence">[],
  ): NormalizedEvent[] {
    return events.map((event, sequence) => ({ sequence, ...event }));
  }

  private firstEventContent(
    events: NormalizedEvent[],
    kind: NormalizedEventKind,
  ): string {
    return events.find((event) => event.kind === kind)?.content ?? "";
  }

  private parseJsonValue(value: unknown): unknown {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  private jsonText(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  private sha256(content: string): string {
    return createHash("sha256").update(content).digest("hex");
  }

  private record(value: unknown): JsonRecord | undefined {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as JsonRecord)
      : undefined;
  }

  private firstString(...values: unknown[]): string | undefined {
    return values.find(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
  }

  private firstNumber(...values: unknown[]): number | undefined {
    return values.find(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value),
    );
  }

  private version(value: unknown): string | undefined {
    if (typeof value === "string" && value.length > 0) return value;
    return typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : undefined;
  }

  private timestamp(value: unknown): string | undefined {
    if (typeof value === "string" && !Number.isNaN(Date.parse(value)))
      return value;
    if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
    const milliseconds = value < 10_000_000_000 ? value * 1_000 : value;
    return new Date(milliseconds).toISOString();
  }
}
