import type {
  JsonValue,
  NormalizationDraft,
  NormalizedEventDraft,
} from "../types";
import { TraceAdapter } from "./trace-adapter";

export class PiTraceAdapter extends TraceAdapter {
  readonly agent = "pi" as const;

  matchesPath(path: string): boolean {
    return this.pathHasChild(path, "pi", ["sessions"]);
  }

  normalize(content: string, sourcePath: string): NormalizationDraft {
    const allRecords = this.parseJsonLines(content, sourcePath || "Pi trace");
    const header = allRecords.find((record) => record.type === "session");
    if (!header) throw new Error("Pi trace is missing its session record");

    const sessionId = this.firstString(header.id);
    if (!sessionId) throw new Error("Pi session record is missing an id");

    const records = allRecords;
    const events: NormalizedEventDraft[] = [];
    const assistantState = { model: "", stopReason: "", hasUsage: false };
    let provider = "";
    const usage = {
      input_tokens: 0,
      output_tokens: 0,
      cached_input_tokens: 0,
      cache_write_input_tokens: 0,
      total_tokens: 0,
      cost: 0,
    };

    for (const record of records) {
      const parentId = this.firstString(record.parentId);
      if (record.type === "model_change") {
        assistantState.model =
          this.firstString(record.modelId) ?? assistantState.model;
        provider = this.firstString(record.provider) ?? provider;
        continue;
      }

      if (record.type === "compaction") {
        const summary = this.firstString(record.summary);
        if (summary) {
          events.push(
            this.systemContentEvent("compaction", summary, {
              timestamp: this.timestamp(record.timestamp),
              sourceId: this.firstString(record.id),
              parentId,
            }),
          );
        }
        continue;
      }

      if (record.type === "custom_message") {
        const customContent = this.firstString(record.content);
        if (customContent) {
          events.push(
            this.systemContentEvent(
              this.firstString(record.customType) ?? "custom_message",
              customContent,
              {
                timestamp: this.timestamp(record.timestamp),
                sourceId: this.firstString(record.id),
                parentId,
              },
            ),
          );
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
        const event = this.userContentEvent(this.textAndAttachments(parts), {
          timestamp,
          sourceId,
          parentId,
        });
        if (event) events.push(event);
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
          error: this.boolean(message.isError),
          timestamp,
          source_id: sourceId,
          parent_id: parentId,
        });
        continue;
      }

      this.appendAssistantMessage(role, events, parts, {
        prepare: () => {
          this.updateAssistantState(
            assistantState,
            [message.model, message.responseModel],
            [message.stopReason],
            this.addUsage(usage, message.usage),
          );
          provider = this.firstString(message.provider) ?? provider;
        },
        context: () => ({
          model: assistantState.model || undefined,
          timestamp,
          sourceId,
          parentId,
        }),
        appendNonContent: (part) => {
          if (part.type !== "toolCall") return;
          events.push({
            kind: "tool_call",
            call_id: this.firstString(part.id),
            name: this.firstString(part.name),
            arguments: part.arguments,
            model: assistantState.model || undefined,
            timestamp,
            source_id: sourceId,
            parent_id: parentId,
          });
        },
      });
    }

    const timestamps = this.timestamps(records);
    const version = this.version(header.version);

    return {
      sessionId,
      sourceVersion: version,
      task: { working_directory: this.firstString(header.cwd) },
      events,
      outcome: { status: this.outcome(assistantState.stopReason) },
      usage: assistantState.hasUsage ? usage : undefined,
      metadata: {
        started_at: this.timestamp(header.timestamp) ?? timestamps[0],
        finished_at: timestamps.at(-1),
        agent_version: version,
        model: assistantState.model || undefined,
        provider: provider || undefined,
      },
    };
  }

  private addUsage(
    target: {
      input_tokens: number;
      output_tokens: number;
      cached_input_tokens: number;
      cache_write_input_tokens: number;
      total_tokens: number;
      cost: number;
    },
    value: JsonValue | undefined,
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

  private outcome(stopReason: string): NormalizationDraft["outcome"]["status"] {
    if (stopReason === "stop") return "completed";
    if (stopReason === "aborted") return "aborted";
    if (stopReason === "error") return "failed";
    return "truncated";
  }
}
