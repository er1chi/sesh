import { decodeJson, jsonRecord } from "@/utils/json";
import { basename, extname, normalize, sep } from "node:path";
import { type } from "arktype";
import { inspectTraceContent, type TraceInspection } from "../trace-inspection";
import type {
  IngestAgent,
  JsonRecord,
  JsonValue,
  NormalizationDraft,
  NormalizedAttachment,
  NormalizedEventDraft,
} from "../types";
import { contentEvent } from "./normalized-events";

const nonEmptyString = type("string > 0");
const finiteNumber = type("number").narrow(Number.isFinite);
const booleanValue = type("boolean");

interface NormalizedContent {
  text: string;
  attachments: NormalizedAttachment[];
}

interface EventContext {
  model?: string;
  timestamp?: string;
  sourceId?: string;
  parentId?: string;
  extras?: JsonRecord;
}

interface MessageEventContext extends EventContext {
  role: "user" | "assistant";
  hasToolUse: boolean;
}

interface AssistantMessageHandlers {
  prepare(): void;
  context(): EventContext;
  appendNonContent(part: JsonRecord): void;
}

interface AssistantState {
  model: string;
  stopReason: string;
  hasUsage: boolean;
}

export abstract class TraceAdapter {
  abstract readonly agent: IngestAgent;
  abstract matchesPath(path: string): boolean;
  abstract normalize(content: string, sourcePath: string): NormalizationDraft;

  inspect(content: string, completeJsonDocument = false): TraceInspection {
    return inspectTraceContent(content, completeJsonDocument);
  }

  protected parseJsonDocument(content: string, source: string): JsonRecord {
    const value = decodeJson(content);
    if (value === undefined) throw new Error(`${source} contains invalid JSON`);
    const document = this.record(value);
    if (!document) throw new Error(`${source} does not contain a JSON object`);
    return document;
  }

  protected parseJsonLines(content: string, source: string): JsonRecord[] {
    const records: JsonRecord[] = [];
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]?.trim();
      if (!line) continue;

      const value = decodeJson(line);
      if (value === undefined) {
        throw new Error(`${source} has invalid JSON at line ${index + 1}`);
      }
      const record = this.record(value);
      if (!record) {
        throw new Error(
          `${source} has a non-object record at line ${index + 1}`,
        );
      }
      records.push(record);
    }
    if (records.length === 0) throw new Error(`${source} is empty`);
    return records;
  }

  protected textAndAttachments(values: JsonValue[]): NormalizedContent {
    const texts: string[] = [];
    const attachments: NormalizedAttachment[] = [];
    for (const value of values) {
      const part = this.record(value);
      if (!part) continue;
      const text = this.firstString(
        part.text,
        part.input_text,
        part.output_text,
      );
      if (text) texts.push(text);
      if (part.type === "image") {
        const source = this.record(part.source);
        const data = this.firstString(part.data, source?.data);
        if (data) {
          attachments.push({
            mime_type: this.firstString(
              part.mimeType,
              part.mime_type,
              source?.media_type,
            ),
            data,
          });
        }
      }
    }
    return { text: texts.join("\n"), attachments };
  }

  protected contentText(value: JsonValue | undefined): string {
    if (value === undefined) return "";
    if (nonEmptyString.allows(value)) return value;
    if (Array.isArray(value)) {
      return value
        .map((part) => this.contentText(part))
        .filter(Boolean)
        .join("\n");
    }
    const record = this.record(value);
    if (!record) return "";
    return (
      this.firstString(
        record.text,
        record.input_text,
        record.output_text,
        record.message,
        record.reasoning,
      ) ?? this.contentText(record.content)
    );
  }

  protected sessionIdFromPath(sourcePath: string, content: string): string {
    if (sourcePath) {
      const extension = extname(sourcePath);
      const name = basename(sourcePath, extension);
      if (name) return name;
    }
    return `${this.agent}-${new Bun.CryptoHasher("sha256").update(content).digest("hex").slice(0, 16)}`;
  }

  protected pathParts(path: string): string[] {
    return normalize(path).split(sep);
  }

  protected pathHasChild(
    path: string,
    parent: string,
    children: readonly string[],
  ): boolean {
    const parts = this.pathParts(path);
    return parts.some(
      (part, index) =>
        part === parent && children.includes(parts[index + 1] ?? ""),
    );
  }

  protected systemContentEvent(
    name: string | undefined,
    content: string,
    context: EventContext,
  ): NormalizedEventDraft {
    return contentEvent({
      kind: "system",
      name,
      content,
      timestamp: context.timestamp,
      sourceId: context.sourceId,
      parentId: context.parentId,
      extras: context.extras,
    });
  }

  protected userContentEvent(
    normalized: NormalizedContent,
    context: EventContext,
  ): NormalizedEventDraft | undefined {
    if (!normalized.text && normalized.attachments.length === 0) {
      return undefined;
    }
    return contentEvent({
      kind: "user",
      content: normalized.text || undefined,
      attachments: normalized.attachments.length
        ? normalized.attachments
        : undefined,
      timestamp: context.timestamp,
      sourceId: context.sourceId,
      parentId: context.parentId,
      extras: context.extras,
    });
  }

  protected updateAssistantState(
    state: AssistantState,
    modelCandidates: (JsonValue | undefined)[],
    stopReasonCandidates: (JsonValue | undefined)[],
    usageAdded: boolean,
  ): void {
    state.model = this.firstString(...modelCandidates) ?? state.model;
    state.stopReason =
      this.firstString(...stopReasonCandidates) ?? state.stopReason;
    if (usageAdded) state.hasUsage = true;
  }

  protected appendAssistantMessage(
    role: string | undefined,
    events: NormalizedEventDraft[],
    parts: JsonValue[],
    handlers: AssistantMessageHandlers,
  ): void {
    if (role !== "assistant") return;
    handlers.prepare();
    const context = handlers.context();
    for (const partValue of parts) {
      const part = this.record(partValue);
      if (!part) continue;
      const event = this.assistantContentEvent(part, context);
      if (event) events.push(event);
      else handlers.appendNonContent(part);
    }
  }

  protected messageTextEvent(
    part: JsonRecord,
    context: MessageEventContext,
  ): NormalizedEventDraft | undefined {
    if (part.type !== "text") return undefined;
    const text = this.firstString(part.text);
    if (!text) return undefined;
    return contentEvent({
      kind: context.role,
      channel:
        context.role === "assistant" && !context.hasToolUse
          ? "final"
          : undefined,
      content: text,
      model: context.model,
      timestamp: context.timestamp,
      sourceId: context.sourceId,
    });
  }

  private assistantContentEvent(
    part: JsonRecord,
    context: EventContext,
  ): NormalizedEventDraft | undefined {
    let channel: "analysis" | "final" | undefined;
    if (part.type === "thinking") channel = "analysis";
    if (part.type === "text") channel = "final";
    if (!channel) return undefined;

    const content = this.firstString(
      channel === "analysis" ? part.thinking : part.text,
    );
    if (!content) return undefined;
    return contentEvent({
      kind: "assistant",
      channel,
      content,
      model: context.model,
      timestamp: context.timestamp,
      sourceId: context.sourceId,
      parentId: context.parentId,
      extras: context.extras,
    });
  }

  protected timestamps(records: JsonRecord[]): string[] {
    return records
      .map((record) => this.timestamp(record.timestamp))
      .filter((value): value is string => Boolean(value));
  }

  protected parseJsonValue(
    value: JsonValue | undefined,
  ): JsonValue | undefined {
    if (!nonEmptyString.allows(value)) return value;
    return decodeJson(value) ?? value;
  }

  protected jsonText(value: JsonValue | undefined): string | undefined {
    if (value === undefined) return undefined;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  protected record(value: JsonValue | undefined): JsonRecord | undefined {
    return jsonRecord.allows(value) ? value : undefined;
  }

  protected firstString(
    ...values: (JsonValue | undefined)[]
  ): string | undefined {
    return values.find(nonEmptyString.allows);
  }

  protected firstNumber(
    ...values: (JsonValue | undefined)[]
  ): number | undefined {
    return values.find(finiteNumber.allows);
  }

  protected boolean(value: JsonValue | undefined): boolean | undefined {
    return booleanValue.allows(value) ? value : undefined;
  }

  protected version(value: JsonValue | undefined): string | undefined {
    if (nonEmptyString.allows(value)) return value;
    return finiteNumber.allows(value) ? String(value) : undefined;
  }

  protected timestamp(value: JsonValue | undefined): string | undefined {
    if (nonEmptyString.allows(value) && !Number.isNaN(Date.parse(value))) {
      return value;
    }
    if (!finiteNumber.allows(value)) return undefined;
    const milliseconds = value < 10_000_000_000 ? value * 1_000 : value;
    return new Date(milliseconds).toISOString();
  }
}
