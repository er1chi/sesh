type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nestedRecord(record: JsonRecord, key: string): JsonRecord | undefined {
  const value = record[key];
  return isRecord(value) ? value : undefined;
}

function firstString(...values: unknown[]): string | undefined {
  return values.find(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
}

function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(contentText).filter(Boolean).join("\n");
  if (!isRecord(value)) return "";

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
  const message = nestedRecord(record, "message");
  const payload = nestedRecord(record, "payload");
  const payloadMessage = payload && nestedRecord(payload, "message");
  const role = firstString(
    record.role,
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
      message?.content ??
      payload?.content ??
      payloadMessage?.content ??
      payload?.message ??
      payload,
  ).trim();
}

function recordsFromJson(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter(isRecord);
  if (!isRecord(value)) return [];

  const records = [value];
  for (const key of ["messages", "history", "conversation"]) {
    const nested = value[key];
    if (Array.isArray(nested)) records.push(...nested.filter(isRecord));
  }
  return records;
}

function recordsFromJsonLines(content: string): JsonRecord[] {
  const records: JsonRecord[] = [];
  for (const line of content.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value: unknown = JSON.parse(line);
      if (isRecord(value)) records.push(value);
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

export function titleFromTracePrefix(
  content: string,
  completeJsonDocument = false,
): string | undefined {
  let records: JsonRecord[] = [];
  if (completeJsonDocument) {
    try {
      records = recordsFromJson(JSON.parse(content));
    } catch {
      records = [];
    }
  }
  if (records.length === 0) records = recordsFromJsonLines(content);

  for (const record of records) {
    if (roleFor(record) !== "user") continue;
    const title = titleFromText(textFor(record));
    if (title) return title;
  }
  return undefined;
}
