import { type } from "arktype";

const jsonRecord = type({
  "[string]": "unknown",
}).narrow((value) => !Array.isArray(value));

type JsonRecord = typeof jsonRecord.infer;

function nestedRecord(record: JsonRecord, key: string): JsonRecord | undefined {
  const value = record[key];
  return jsonRecord.allows(value) ? value : undefined;
}

function firstString(...values: unknown[]): string | undefined {
  return values.find(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
}

function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return value.map(contentText).filter(Boolean).join("\n");
  if (!jsonRecord.allows(value)) return "";

  const direct = firstString(
    value.text,
    value.input_text,
    value.output_text,
    value.thinking,
  );
  if (direct) return direct;
  return contentText(value.content ?? value.message ?? value.parts);
}

function roleFor(record: JsonRecord): string | undefined {
  const info = nestedRecord(record, "info");
  const message = nestedRecord(record, "message");
  const payload = nestedRecord(record, "payload");
  const payloadMessage = payload && nestedRecord(payload, "message");
  const role = firstString(
    record.role,
    info?.role,
    message?.role,
    payload?.role,
    payloadMessage?.role,
  );
  if (role) return role;

  const type = firstString(record.type, payload?.type);
  if (type === "user" || type === "user_message") return "user";
  return type === "assistant" ? "assistant" : undefined;
}

function textFor(record: JsonRecord): string {
  const message = nestedRecord(record, "message");
  const payload = nestedRecord(record, "payload");
  const payloadMessage = payload && nestedRecord(payload, "message");

  return contentText(
    record.content ??
      record.parts ??
      message?.content ??
      payload?.content ??
      payloadMessage?.content ??
      payload?.message ??
      payload,
  ).trim();
}

function recordsFromJson(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter(jsonRecord.allows);
  if (!jsonRecord.allows(value)) return [];

  const records = [value];
  for (const key of ["messages", "history", "conversation"]) {
    const nested = value[key];
    if (Array.isArray(nested)) {
      records.push(...nested.filter(jsonRecord.allows));
    }
  }
  return records;
}

function recordsFromJsonLines(content: string): JsonRecord[] {
  const records: JsonRecord[] = [];
  for (const line of content.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value: unknown = JSON.parse(line);
      if (jsonRecord.allows(value)) records.push(value);
    } catch {
      // A partial final line is expected when only a prefix was read.
    }
  }
  return records;
}

function titleFromText(text: string): string | undefined {
  const title = text.replace(/\s+/g, " ").trim();
  if (!title) return undefined;
  return title.length > 72 ? `${title.slice(0, 69)}…` : title;
}

export interface SessionTraceMetadata {
  title?: string;
  workingDirectory?: string;
}

function recordsFromTracePrefix(
  content: string,
  completeJsonDocument: boolean,
): JsonRecord[] {
  let records: JsonRecord[] = [];
  if (completeJsonDocument) {
    try {
      records = recordsFromJson(JSON.parse(content));
    } catch {
      records = [];
    }
  }
  return records.length > 0 ? records : recordsFromJsonLines(content);
}

function titleFromRecords(records: JsonRecord[]): string | undefined {
  for (const record of records) {
    const payload = nestedRecord(record, "payload");
    if (payload?.type !== "user_message") continue;
    const title = titleFromText(textFor(record));
    if (title) return title;
  }

  for (const record of records) {
    if (roleFor(record) !== "user") continue;
    const title = titleFromText(textFor(record));
    if (title) return title;
  }
  return undefined;
}

function isConversationMessage(record: JsonRecord): boolean {
  const payload = nestedRecord(record, "payload");
  if (payload?.type === "user_message") return true;
  const role = roleFor(record);
  return role === "user" || role === "assistant" || role === "model";
}

export function messageTextsFromTraceContent(
  content: string,
  completeJsonDocument = false,
): string[] {
  return recordsFromTracePrefix(content, completeJsonDocument)
    .filter(isConversationMessage)
    .map(textFor)
    .filter((text) => text.length > 0);
}

function workingDirectoryFromRecords(
  records: JsonRecord[],
): string | undefined {
  for (const record of records) {
    const info = nestedRecord(record, "info");
    const payload = nestedRecord(record, "payload");
    const workingDirectory = firstString(
      record.cwd,
      info?.directory,
      payload?.cwd,
      record.workingDirectory,
      payload?.workingDirectory,
      record.working_directory,
      payload?.working_directory,
    );
    if (workingDirectory) return workingDirectory;
  }
  return undefined;
}

export function metadataFromTracePrefix(
  content: string,
  completeJsonDocument = false,
): SessionTraceMetadata {
  const records = recordsFromTracePrefix(content, completeJsonDocument);
  return {
    title: titleFromRecords(records),
    workingDirectory: workingDirectoryFromRecords(records),
  };
}

export function titleFromTracePrefix(
  content: string,
  completeJsonDocument = false,
): string | undefined {
  return metadataFromTracePrefix(content, completeJsonDocument).title;
}
