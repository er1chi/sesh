import { basename, extname, normalize, sep } from "node:path";
import { type } from "arktype";
import { inspectTraceContent, type TraceInspection } from "../trace-inspection";
import {
  jsonRecord,
  jsonValue,
  type IngestAgent,
  type JsonRecord,
  type JsonValue,
  type NormalizationDraft,
  type NormalizedAttachment,
} from "../types";

const nonEmptyString = type("string > 0");
const finiteNumber = type("number").narrow(Number.isFinite);
const booleanValue = type("boolean");

interface NormalizedContent {
  text: string;
  attachments: NormalizedAttachment[];
}

export abstract class TraceAdapter {
  abstract readonly agent: IngestAgent;
  abstract matchesPath(path: string): boolean;
  abstract normalize(content: string, sourcePath: string): NormalizationDraft;

  inspect(content: string, completeJsonDocument = false): TraceInspection {
    return inspectTraceContent(content, completeJsonDocument);
  }

  protected parseJsonDocument(content: string, source: string): JsonRecord {
    let value: JsonValue;
    try {
      const parsed = jsonValue(JSON.parse(content));
      if (parsed instanceof type.errors) {
        throw new Error(`${source} contains invalid JSON`);
      }
      value = parsed;
    } catch {
      throw new Error(`${source} contains invalid JSON`);
    }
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

      let value: JsonValue;
      try {
        const parsed = jsonValue(JSON.parse(line));
        if (parsed instanceof type.errors) {
          throw new Error(`${source} has invalid JSON at line ${index + 1}`);
        }
        value = parsed;
      } catch {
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

  protected parseJsonValue(
    value: JsonValue | undefined,
  ): JsonValue | undefined {
    if (!nonEmptyString.allows(value)) return value;
    try {
      const parsed = jsonValue(JSON.parse(value));
      return parsed instanceof type.errors ? value : parsed;
    } catch {
      return value;
    }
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
