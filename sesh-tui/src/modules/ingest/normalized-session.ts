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

    const source: NormalizedSession["source"] = {
      path: sourcePath,
      format: agent,
      sha256: this.sha256(content),
      raw: content,
    };
    if (draft.sourceVersion) source.version = draft.sourceVersion;

    const session: NormalizedSession = {
      schema_version: SCHEMA_VERSION,
      session_id: draft.sessionId,
      source,
      task: {
        ...draft.task,
        prompt:
          draft.task?.prompt ?? this.firstEventContent(events, "user") ?? "",
      },
      events,
      outcome: draft.outcome,
      metadata: {
        ...draft.metadata,
        agent,
      },
    };
    if (draft.usage) session.usage = draft.usage;
    return session;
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
