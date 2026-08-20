import type {
  JsonValue,
  NormalizationDraft,
  NormalizedEventDraft,
} from "../types";
import { TraceAdapter } from "./trace-adapter";

export class ClaudeTraceAdapter extends TraceAdapter {
  readonly agent = "claude" as const;

  matchesPath(path: string): boolean {
    return this.pathHasChild(path, "claude", ["projects"]);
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
    const assistantState = { model: "", stopReason: "", hasUsage: false };
    let version = "";
    let workingDirectory = "";
    let tools: JsonValue[] | undefined;
    const toolNames = new Map<string, string>();
    const usage = {
      input_tokens: 0,
      output_tokens: 0,
      cached_input_tokens: 0,
      cache_write_input_tokens: 0,
      total_tokens: 0,
    };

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
          events.push(
            this.systemContentEvent("compaction", summary, {
              timestamp,
              sourceId,
              parentId,
              extras: branchExtras,
            }),
          );
        }
        continue;
      }

      if (record.type === "system") {
        assistantState.model =
          this.firstString(record.model) ?? assistantState.model;
        tools = Array.isArray(record.tools) ? record.tools : tools;
        const systemContent = this.firstString(record.content);
        if (systemContent) {
          events.push(
            this.systemContentEvent(undefined, systemContent, {
              timestamp,
              sourceId,
              parentId,
              extras: branchExtras,
            }),
          );
        }
        continue;
      }

      const message = this.record(record.message);
      if (!message) continue;
      const role = this.firstString(message.role, record.type);
      const messageText = this.firstString(message.content);
      let parts: JsonValue[] = [];
      if (Array.isArray(message.content)) {
        parts = message.content;
      } else if (messageText) {
        parts = [{ type: "text", text: messageText }];
      }

      if (role === "user") {
        for (const partValue of parts) {
          const part = this.record(partValue);
          if (!part) continue;
          if (part.type === "tool_result") {
            const partContent = part.content;
            let contentParts: JsonValue[] = [];
            if (Array.isArray(partContent)) {
              contentParts = partContent;
            } else if (partContent !== undefined) {
              contentParts = [{ type: "text", text: partContent }];
            }
            const normalized = this.textAndAttachments(contentParts);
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
            const event = this.userContentEvent(
              this.textAndAttachments([part]),
              {
                timestamp,
                sourceId,
                parentId,
                extras: branchExtras,
              },
            );
            if (event) events.push(event);
          }
        }
        continue;
      }

      this.appendAssistantMessage(role, events, parts, {
        prepare: () =>
          this.updateAssistantState(
            assistantState,
            [message.model],
            [message.stop_reason, message.stopReason],
            this.addUsage(usage, message.usage),
          ),
        context: () => ({
          model: assistantState.model || undefined,
          timestamp,
          sourceId,
          parentId,
          extras: branchExtras,
        }),
        appendNonContent: (part) => {
          if (part.type === "tool_use" || part.type === "server_tool_use") {
            const callId = this.firstString(part.id);
            const name = this.firstString(part.name);
            if (callId && name) toolNames.set(callId, name);
            events.push({
              kind: "tool_call",
              call_id: callId,
              name,
              arguments: part.input,
              model: assistantState.model || undefined,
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
        },
      });
    }

    const timestamps = this.timestamps(records);

    return {
      sessionId,
      sourceVersion: version || undefined,
      task: { working_directory: workingDirectory || undefined },
      events,
      outcome: { status: this.outcome(assistantState.stopReason) },
      usage: assistantState.hasUsage ? usage : undefined,
      metadata: {
        started_at: timestamps[0],
        finished_at: timestamps.at(-1),
        agent_version: version || undefined,
        model: assistantState.model || undefined,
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
