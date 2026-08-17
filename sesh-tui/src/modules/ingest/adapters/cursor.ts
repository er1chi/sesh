import type { NormalizationDraft, NormalizedEventDraft } from "../types";
import { TraceAdapter } from "./trace-adapter";

export class CursorTraceAdapter extends TraceAdapter {
  readonly agent = "cursor" as const;

  matchesPath(path: string): boolean {
    const parts = this.pathParts(path);
    return parts.some(
      (part, index) => part === "cursor" && parts[index + 1] === "projects",
    );
  }

  normalize(content: string, sourcePath: string): NormalizationDraft {
    const records = this.parseJsonLines(content, sourcePath || "Cursor trace");
    const events: NormalizedEventDraft[] = [];
    let outcome: NormalizationDraft["outcome"]["status"] = "truncated";

    records.forEach((record, recordIndex) => {
      if (record.type === "turn_ended") {
        const status = this.firstString(record.status);
        if (status === "success") outcome = "completed";
        else if (status === "cancelled" || status === "canceled") {
          outcome = "aborted";
        } else if (status === "error" || status === "failed") {
          outcome = "failed";
        }
        return;
      }

      const role = this.firstString(record.role);
      const message = this.record(record.message);
      if (!message || (role !== "user" && role !== "assistant")) return;
      const parts = Array.isArray(message.content) ? message.content : [];
      const hasToolUse = parts.some(
        (part) => this.record(part)?.type === "tool_use",
      );

      parts.forEach((partValue, partIndex) => {
        const part = this.record(partValue);
        if (!part) return;
        if (part.type === "text") {
          const text = this.firstString(part.text);
          if (text) {
            events.push({
              kind: role,
              channel:
                role === "assistant" && !hasToolUse ? "final" : undefined,
              content: text,
            });
          }
        } else if (role === "assistant" && part.type === "tool_use") {
          events.push({
            kind: "tool_call",
            call_id: `cursor-${recordIndex}-${partIndex}`,
            name: this.firstString(part.name),
            arguments: part.input,
          });
        }
      });
    });

    return {
      sessionId: this.sessionIdFromPath(sourcePath, content),
      events,
      outcome: { status: outcome },
    };
  }
}
