import { basename, extname, normalize, sep } from "node:path";
import type {
  IngestAgent,
  JsonRecord,
  NormalizationDraft,
  NormalizedAttachment,
} from "../types";

export abstract class TraceAdapter {
  abstract readonly agent: IngestAgent;
  abstract matchesPath(path: string): boolean;
  abstract normalize(content: string, sourcePath: string): NormalizationDraft;

  protected parseJsonDocument(content: string, source: string): JsonRecord {
    let value: unknown;
    try {
      value = JSON.parse(content);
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

      let value: unknown;
      try {
        value = JSON.parse(line);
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

  protected activeBranch(
    records: JsonRecord[],
    options: {
      idKeys: string[];
      parentKeys: string[];
      include: (record: JsonRecord) => boolean;
    },
  ): JsonRecord[] {
    const idFor = (record: JsonRecord) =>
      this.firstString(...options.idKeys.map((key) => record[key]));
    const entries = records.filter(
      (record) => options.include(record) && idFor(record),
    );
    const byId = new Map(
      entries.map((entry) => [idFor(entry) as string, entry]),
    );
    const branch: JsonRecord[] = [];
    const visited = new Set<string>();
    let current = entries.at(-1);

    while (current) {
      const id = idFor(current);
      if (!id || visited.has(id)) break;
      visited.add(id);
      branch.push(current);
      const parentId = this.firstString(
        ...options.parentKeys.map((key) => current?.[key]),
      );
      current = parentId ? byId.get(parentId) : undefined;
    }

    return branch.reverse();
  }

  protected textAndAttachments(values: unknown[]): {
    text: string;
    attachments: NormalizedAttachment[];
  } {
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

  protected contentText(value: unknown): string {
    if (typeof value === "string") return value;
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

  protected parseJsonValue(value: unknown): unknown {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  protected jsonText(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  protected record(value: unknown): JsonRecord | undefined {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as JsonRecord)
      : undefined;
  }

  protected firstString(...values: unknown[]): string | undefined {
    return values.find(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
  }

  protected firstNumber(...values: unknown[]): number | undefined {
    return values.find(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value),
    );
  }

  protected version(value: unknown): string | undefined {
    if (typeof value === "string" && value.length > 0) return value;
    return typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : undefined;
  }

  protected timestamp(value: unknown): string | undefined {
    if (typeof value === "string" && !Number.isNaN(Date.parse(value))) {
      return value;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
    const milliseconds = value < 10_000_000_000 ? value * 1_000 : value;
    return new Date(milliseconds).toISOString();
  }
}
