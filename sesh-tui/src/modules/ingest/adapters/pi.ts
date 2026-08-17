import type { NormalizationDraft, NormalizedEventDraft } from "../types";
import { TraceAdapter } from "./trace-adapter";

export class PiTraceAdapter extends TraceAdapter {
  readonly agent = "pi" as const;

  matchesPath(path: string): boolean {
    const parts = this.pathParts(path);
    return parts.some(
      (part, index) => part === "pi" && parts[index + 1] === "sessions",
    );
  }

  normalize(content: string, sourcePath: string): NormalizationDraft {
    const allRecords = this.parseJsonLines(content, sourcePath || "Pi trace");
    const header = allRecords.find((record) => record.type === "session");
    if (!header) throw new Error("Pi trace is missing its session record");

    const sessionId = this.firstString(header.id);
    if (!sessionId) throw new Error("Pi session record is missing an id");

    const records = allRecords;
    const events: NormalizedEventDraft[] = [];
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
      const parentId = this.firstString(record.parentId);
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
            parent_id: parentId,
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
            parent_id: parentId,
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
            parent_id: parentId,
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
          parent_id: parentId,
        });
        continue;
      }

      if (role !== "assistant") continue;
      model = this.firstString(message.model, message.responseModel) ?? model;
      provider = this.firstString(message.provider) ?? provider;
      finalStopReason = this.firstString(message.stopReason) ?? finalStopReason;
      if (this.addUsage(usage, message.usage)) hasUsage = true;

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
              parent_id: parentId,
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
              parent_id: parentId,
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
            parent_id: parentId,
          });
        }
      }
    }

    const timestamps = records
      .map((record) => this.timestamp(record.timestamp))
      .filter((value): value is string => Boolean(value));
    const version = this.version(header.version);

    return {
      sessionId,
      sourceVersion: version,
      task: { working_directory: this.firstString(header.cwd) },
      events,
      outcome: { status: this.outcome(finalStopReason) },
      usage: hasUsage ? usage : undefined,
      metadata: {
        started_at: this.timestamp(header.timestamp) ?? timestamps[0],
        finished_at: timestamps.at(-1),
        agent_version: version,
        model: model || undefined,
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

  private outcome(stopReason: string): NormalizationDraft["outcome"]["status"] {
    if (stopReason === "stop") return "completed";
    if (stopReason === "aborted") return "aborted";
    if (stopReason === "error") return "failed";
    return "truncated";
  }
}
