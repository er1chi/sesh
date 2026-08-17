import { createHash } from "node:crypto";
import {
  SCHEMA_VERSION,
  type IngestAgent,
  type NormalizationDraft,
  type NormalizedEvent,
  type NormalizedSession,
} from "./types";

export class NormalizedSessionFinalizer {
  finalize(
    agent: IngestAgent,
    content: string,
    sourcePath: string,
    draft: NormalizationDraft,
  ): NormalizedSession {
    const events = draft.events.map((event, sequence) => ({
      sequence,
      ...event,
    }));

    return {
      schema_version: SCHEMA_VERSION,
      session_id: draft.sessionId,
      source: {
        path: sourcePath,
        format: agent,
        ...(draft.sourceVersion ? { version: draft.sourceVersion } : {}),
        sha256: this.sha256(content),
        raw: content,
      },
      task: {
        ...draft.task,
        prompt:
          draft.task?.prompt ?? this.firstEventContent(events, "user") ?? "",
      },
      events,
      outcome: draft.outcome,
      ...(draft.usage ? { usage: draft.usage } : {}),
      metadata: {
        ...draft.metadata,
        agent,
      },
    };
  }

  private firstEventContent(
    events: NormalizedEvent[],
    kind: NormalizedEvent["kind"],
  ): string | undefined {
    return events.find((event) => event.kind === kind)?.content;
  }

  private sha256(content: string): string {
    return createHash("sha256").update(content).digest("hex");
  }
}
