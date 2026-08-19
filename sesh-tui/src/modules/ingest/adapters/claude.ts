import type {
  JsonValue,
  NormalizationDraft,
  NormalizedEventDraft,
} from "../types";
import { TraceAdapter } from "./trace-adapter";

export class ClaudeTraceAdapter extends TraceAdapter {
  readonly agent = "claude" as const;

  matchesPath(path: string): boolean {
    const parts = this.pathParts(path);
    return parts.some(
      (part, index) => part === "claude" && parts[index + 1] === "projects",
    );
  }

  normalize(content: string, sourcePath: string): NormalizationDraft {
    const allRecords = this.parseJsonLines(
      content,
      sourcePath || "Claude trace",
    );
    const sessionId =
      allRecords
        .map((record) => this.firstString(record.sessionId, record.session_id))
        .find(Boolean) ?? this.sessionIdFromPath(sourcePath, content);
    const records = allRecords;
    const events: NormalizedEventDraft[] = [];
    let model = "";
    let version = "";
    let workingDirectory = "";
    let finalStopReason = "";
    let tools: JsonValue[] | undefined;
    const toolNames = new Map<string, string>();
    const usage = {
      input_tokens: 0,
      output_tokens: 0,
      cached_input_tokens: 0,
      cache_write_input_tokens: 0,
      total_tokens: 0,
    };
    let hasUsage = false;

    for (const record of records) {
      const timestamp = this.timestamp(record.timestamp);
      const sourceId = this.firstString(record.uuid, record.id);
      const parentId = this.firstString(record.parentUuid, record.parentId);
      const branchExtras =
        record.isSidechain === true ? { sidechain: true } : undefined;
      version = this.version(record.version) ?? version;
      workingDirectory = this.firstString(record.cwd) ?? workingDirectory;

      if (record.type === "summary") {
        const summary = this.firstString(record.summary);
        if (summary) {
          events.push({
            kind: "system",
            name: "compaction",
            content: summary,
            timestamp,
            source_id: sourceId,
            parent_id: parentId,
            extras: branchExtras,
          });
        }
        continue;
      }

      if (record.type === "system") {
        model = this.firstString(record.model) ?? model;
        tools = Array.isArray(record.tools) ? record.tools : tools;
        const systemContent = this.firstString(record.content);
        if (systemContent) {
          events.push({
            kind: "system",
            content: systemContent,
            timestamp,
            source_id: sourceId,
            parent_id: parentId,
            extras: branchExtras,
          });
        }
        continue;
      }

      const message = this.record(record.message);
      if (!message) continue;
      const role = this.firstString(message.role, record.type);
      const messageText = this.firstString(message.content);
      const parts = Array.isArray(message.content)
        ? message.content
        : messageText
          ? [{ type: "text", text: messageText }]
          : [];

      if (role === "user") {
        for (const partValue of parts) {
          const part = this.record(partValue);
          if (!part) continue;
          if (part.type === "tool_result") {
            const partContent = part.content;
            const normalized = this.textAndAttachments(
              Array.isArray(partContent)
                ? partContent
                : partContent === undefined
                  ? []
                  : [{ type: "text", text: partContent }],
            );
            const callId = this.firstString(part.tool_use_id, part.toolUseId);
            events.push({
              kind: "tool_result",
              call_id: callId,
              name: callId ? toolNames.get(callId) : undefined,
              content: normalized.text || undefined,
              attachments: normalized.attachments.length
                ? normalized.attachments
                : undefined,
              error: this.boolean(part.is_error),
              timestamp,
              source_id: sourceId,
              parent_id: parentId,
              extras: branchExtras,
            });
          } else {
            const normalized = this.textAndAttachments([part]);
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
                extras: branchExtras,
              });
            }
          }
        }
        continue;
      }

      if (role !== "assistant") continue;
      model = this.firstString(message.model) ?? model;
      finalStopReason =
        this.firstString(message.stop_reason, message.stopReason) ??
        finalStopReason;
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
              extras: branchExtras,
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
              extras: branchExtras,
            });
          }
        } else if (
          part.type === "tool_use" ||
          part.type === "server_tool_use"
        ) {
          const callId = this.firstString(part.id);
          const name = this.firstString(part.name);
          if (callId && name) toolNames.set(callId, name);
          events.push({
            kind: "tool_call",
            call_id: callId,
            name,
            arguments: part.input,
            model: model || undefined,
            timestamp,
            source_id: sourceId,
            parent_id: parentId,
            extras: branchExtras,
          });
        } else if (part.type === "web_search_tool_result") {
          events.push({
            kind: "tool_result",
            call_id: this.firstString(part.tool_use_id),
            name: "web_search",
            content:
              this.contentText(part.content) || this.jsonText(part.content),
            timestamp,
            source_id: sourceId,
            parent_id: parentId,
            extras: branchExtras,
          });
        }
      }
    }

    const timestamps = records
      .map((record) => this.timestamp(record.timestamp))
      .filter((value): value is string => Boolean(value));

    return {
      sessionId,
      sourceVersion: version || undefined,
      task: { working_directory: workingDirectory || undefined },
      events,
      outcome: { status: this.outcome(finalStopReason) },
      usage: hasUsage ? usage : undefined,
      metadata: {
        started_at: timestamps[0],
        finished_at: timestamps.at(-1),
        agent_version: version || undefined,
        model: model || undefined,
        tools,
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
    },
    value: JsonValue | undefined,
  ): boolean {
    const usage = this.record(value);
    if (!usage) return false;
    const input = this.firstNumber(usage.input_tokens) ?? 0;
    const output = this.firstNumber(usage.output_tokens) ?? 0;
    const cacheRead = this.firstNumber(usage.cache_read_input_tokens) ?? 0;
    const cacheWrite = this.firstNumber(usage.cache_creation_input_tokens) ?? 0;
    target.input_tokens += input;
    target.output_tokens += output;
    target.cached_input_tokens += cacheRead;
    target.cache_write_input_tokens += cacheWrite;
    target.total_tokens += input + output + cacheRead + cacheWrite;
    return true;
  }

  private outcome(stopReason: string): NormalizationDraft["outcome"]["status"] {
    if (stopReason === "end_turn" || stopReason === "stop_sequence") {
      return "completed";
    }
    if (stopReason === "aborted") return "aborted";
    if (stopReason === "error") return "failed";
    return "truncated";
  }
}
