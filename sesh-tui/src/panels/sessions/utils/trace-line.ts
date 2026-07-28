import {
  closeSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";

const READ_CHUNK_SIZE = 64 * 1024;
const DEFAULT_MAX_LINE_SIZE = 8 * 1024 * 1024;
const DEFAULT_MAX_DOCUMENT_SIZE = 16 * 1024 * 1024;

export function readFileUpTo(
  path: string,
  maxSize = DEFAULT_MAX_DOCUMENT_SIZE,
): string | undefined {
  if (maxSize <= 0 || statSync(path).size > maxSize) return undefined;
  return readFileSync(path, "utf8");
}

export function readLineAt(
  path: string,
  byteOffset: number,
  maxLineSize = DEFAULT_MAX_LINE_SIZE,
): string | undefined {
  if (!Number.isInteger(byteOffset) || byteOffset < 0 || maxLineSize <= 0) {
    return undefined;
  }

  const descriptor = openSync(path, "r");
  const chunks: Buffer[] = [];
  let position = byteOffset;
  let total = 0;

  try {
    while (total < maxLineSize) {
      const buffer = Buffer.allocUnsafe(
        Math.min(READ_CHUNK_SIZE, maxLineSize - total),
      );
      const bytesRead = readSync(
        descriptor,
        buffer,
        0,
        buffer.length,
        position,
      );
      if (bytesRead === 0) break;

      const content = buffer.subarray(0, bytesRead);
      const newline = content.indexOf(0x0a);
      const lineContent = newline === -1 ? content : content.subarray(0, newline);
      chunks.push(Buffer.from(lineContent));
      total += lineContent.length;
      if (newline !== -1) break;
      position += bytesRead;
    }
  } finally {
    closeSync(descriptor);
  }

  if (chunks.length === 0) return undefined;
  const line = Buffer.concat(chunks).toString("utf8");
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}
