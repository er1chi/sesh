import type {
  JsonValue,
  NormalizationDraft,
  NormalizedEventDraft,
  NormalizedEventKind,
  NormalizedUsage,
} from "../types";
import { TraceAdapter } from "./trace-adapter";

export class CodexTraceAdapter extends TraceAdapter {
  readonly agent = "codex" as const;

  matchesPath(path: string): boolean {
    const parts = this.pathParts(path);
    return parts.some(
      (part, index) =>
        part === "codex" &&
        (parts[index + 1] === "sessions" ||
          parts[index + 1] === "archived-sessions"),
    );
  }

  normalize(content: string, sourcePath: string): NormalizationDraft {
    const records = this.parseJsonLines(content, sourcePath || "Codex trace");
    const metadataRecords = records.filter(
      (record) => record.type === "session_meta",
    );
    const initialMetadata = this.record(metadataRecords[0]?.payload);
    const metadata = this.record(metadataRecords.at(-1)?.payload);
    if (!initialMetadata || !metadata) {
      throw new Error("Codex trace is missing its session metadata");
    }

    const sessionId = this.firstString(metadata.id, metadata.session_id);
    if (!sessionId) throw new Error("Codex session metadata is missing an id");

    const events: NormalizedEventDraft[] = [];
    let model = "";
    let outcome: NormalizationDraft["outcome"]["status"] = "truncated";
    let usage: NormalizedUsage | undefined;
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
          usage = this.usage(payload.info) ?? usage;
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

        const kind = this.messageKind(role);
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
        const status = this.firstString(payload.status);
        if (callId && name) toolNames.set(callId, name);
        events.push({
          kind: "tool_call",
          call_id: callId,
          name,
          arguments: this.parseJsonValue(rawArguments),
          model: model || undefined,
          timestamp,
          source_id: sourceId,
          extras: status ? { status } : undefined,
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

    const timestamps = records
      .map((record) => this.timestamp(record.timestamp))
      .filter((value): value is string => Boolean(value));
    const git = this.record(metadata.git);
    const version = this.firstString(metadata.cli_version);

    return {
      sessionId,
      sourceVersion: version,
      task: {
        prompt: taskPrompt || undefined,
        repository: this.firstString(git?.repository_url),
        revision: this.firstString(git?.commit_hash),
        working_directory: this.firstString(metadata.cwd),
      },
      events,
      outcome: { status: outcome },
      usage,
      metadata: {
        started_at: this.timestamp(initialMetadata.timestamp) ?? timestamps[0],
        finished_at: timestamps.at(-1),
        agent_version: version,
        model: model || undefined,
        provider: this.firstString(metadata.model_provider),
        tools: Array.isArray(metadata.dynamic_tools)
          ? metadata.dynamic_tools
          : undefined,
      },
    };
  }

  private messageKind(
    role: string | undefined,
  ): NormalizedEventKind | undefined {
    if (role === "developer" || role === "system") return "system";
    if (role === "user") return "user";
    if (role === "assistant") return "assistant";
    if (role === "tool") return "tool_result";
    return undefined;
  }

  private usage(value: JsonValue | undefined): NormalizedUsage | undefined {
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
}
