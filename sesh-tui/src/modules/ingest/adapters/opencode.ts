import type {
  JsonRecord,
  JsonValue,
  NormalizationDraft,
  NormalizedEventDraft,
} from "../types";
import { contentEvent } from "./normalized-events";
import { TraceAdapter } from "./trace-adapter";

export class OpenCodeTraceAdapter extends TraceAdapter {
  readonly agent = "opencode" as const;

  matchesPath(path: string): boolean {
    const parts = this.pathParts(path);
    return parts.some(
      (part, index) =>
        part === "opencode" && parts[index + 2]?.endsWith(".json"),
    );
  }

  normalize(content: string, sourcePath: string): NormalizationDraft {
    const document = this.parseJsonDocument(
      content,
      sourcePath || "OpenCode trace",
    );
    const info = this.record(document.info);
    if (!info) throw new Error("OpenCode trace is missing session info");
    const sessionId =
      this.firstString(info.id) ?? this.sessionIdFromPath(sourcePath, content);
    const messages = Array.isArray(document.messages) ? document.messages : [];
    const events: NormalizedEventDraft[] = [];
    let model = this.firstString(this.record(info.model)?.id) ?? "";
    let provider = this.firstString(this.record(info.model)?.providerID) ?? "";
    let finalFinish = "";

    for (const messageValue of messages) {
      const message = this.record(messageValue);
      if (!message) continue;
      const messageInfo = this.record(message.info) ?? message;
      const role = this.firstString(messageInfo.role, message.type);
      const timestamp = this.timestamp(this.record(messageInfo.time)?.created);
      const messageId = this.firstString(messageInfo.id);
      const parts = this.messageParts(message);
      const hasToolUse = parts.some(
        (part) => this.record(part)?.type === "tool",
      );

      if (role === "assistant") {
        const messageModel = this.record(messageInfo.model);
        model =
          this.firstString(messageInfo.modelID, messageModel?.id) ?? model;
        provider =
          this.firstString(messageInfo.providerID, messageModel?.providerID) ??
          provider;
        finalFinish = this.firstString(messageInfo.finish) ?? finalFinish;
      }

      for (const partValue of parts) {
        const part = this.record(partValue);
        if (!part) continue;
        const sourceId = this.firstString(part.id, messageId);
        const partTime = this.record(part.time);
        const partTimestamp =
          this.timestamp(partTime?.start ?? partTime?.created) ?? timestamp;
        const messageEvent =
          role === "user" || role === "assistant"
            ? this.messageTextEvent(part, {
                role,
                hasToolUse,
                model: role === "assistant" && model ? model : undefined,
                timestamp: partTimestamp,
                sourceId,
              })
            : undefined;
        if (messageEvent) {
          events.push(messageEvent);
        } else if (part.type === "reasoning" && role === "assistant") {
          const reasoning = this.firstString(part.text);
          if (reasoning) {
            events.push(
              contentEvent({
                kind: "assistant",
                channel: "analysis",
                content: reasoning,
                model: model || undefined,
                timestamp: partTimestamp,
                sourceId,
              }),
            );
          }
        } else if (part.type === "tool" && role === "assistant") {
          const state = this.record(part.state);
          const time = this.record(state?.time) ?? this.record(part.time);
          const callId = this.firstString(part.callID, part.id);
          const name = this.firstString(part.tool, part.name);
          events.push({
            kind: "tool_call",
            call_id: callId,
            name,
            arguments: state?.input,
            model: model || undefined,
            timestamp:
              this.timestamp(time?.start ?? time?.created) ?? timestamp,
            source_id: sourceId,
          });
          const status = this.firstString(state?.status);
          if (status === "completed" || status === "error") {
            const result = state?.output ?? state?.content ?? state?.error;
            events.push({
              kind: "tool_result",
              call_id: callId,
              name,
              content: this.contentText(result) || this.jsonText(result),
              error: status === "error",
              timestamp:
                this.timestamp(time?.end ?? time?.completed) ?? timestamp,
              source_id: sourceId,
            });
          }
        }
      }
    }

    const time = this.record(info.time);
    const tokens = this.record(info.tokens);
    const cache = this.record(tokens?.cache);
    const inputTokens = this.firstNumber(tokens?.input);
    const outputTokens = this.firstNumber(tokens?.output);
    const reasoningTokens = this.firstNumber(tokens?.reasoning);
    const hasUsage = Boolean(tokens);
    const version = this.version(info.version);

    return {
      sessionId,
      sourceVersion: version,
      task: {
        working_directory: this.firstString(
          info.directory,
          this.record(info.location)?.directory,
        ),
      },
      events,
      outcome: { status: this.outcome(finalFinish) },
      usage: hasUsage
        ? {
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            cached_input_tokens: this.firstNumber(cache?.read),
            cache_write_input_tokens: this.firstNumber(cache?.write),
            reasoning_output_tokens: reasoningTokens,
            total_tokens:
              (inputTokens ?? 0) + (outputTokens ?? 0) + (reasoningTokens ?? 0),
            cost: this.firstNumber(info.cost),
          }
        : undefined,
      metadata: {
        started_at: this.timestamp(time?.created),
        finished_at: this.timestamp(time?.updated),
        agent_version: version,
        model: model || undefined,
        provider: provider || undefined,
      },
    };
  }

  private messageParts(message: JsonRecord): JsonValue[] {
    if (Array.isArray(message.parts)) return message.parts;
    if (Array.isArray(message.content)) return message.content;
    const text = this.firstString(message.text);
    if (message.type === "user" && text) return [{ type: "text", text }];
    return [];
  }

  private outcome(finish: string): NormalizationDraft["outcome"]["status"] {
    if (finish === "stop" || finish === "end_turn") return "completed";
    if (finish === "cancelled" || finish === "canceled") return "aborted";
    if (finish === "error") return "failed";
    return "truncated";
  }
}
