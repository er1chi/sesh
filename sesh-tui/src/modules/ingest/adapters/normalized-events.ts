import type {
  JsonRecord,
  NormalizedAttachment,
  NormalizedEventDraft,
  NormalizedEventKind,
} from "../types";

interface ContentEvent {
  kind: Extract<NormalizedEventKind, "system" | "user" | "assistant">;
  content?: string;
  name?: string;
  channel?: "analysis" | "final";
  model?: string;
  attachments?: NormalizedAttachment[];
  timestamp?: string;
  sourceId?: string;
  parentId?: string;
  extras?: JsonRecord;
}

export function contentEvent(event: ContentEvent): NormalizedEventDraft {
  return {
    kind: event.kind,
    name: event.name,
    channel: event.channel,
    content: event.content,
    model: event.model,
    attachments: event.attachments,
    timestamp: event.timestamp,
    source_id: event.sourceId,
    parent_id: event.parentId,
    extras: event.extras,
  };
}
