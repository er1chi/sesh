import { messageTextsFromTraceContent } from "./session-title";

const ELLIPSIS = "…";
const DEFAULT_MAX_CONTENT_BYTES = 160;
const DEFAULT_CONTEXT_BEFORE_BYTES = 24;

export interface SearchPreview {
  lineContent: string;
  matchRanges: [number, number][];
}

export interface SearchPreviewOptions {
  maxContentBytes?: number;
  contextBeforeBytes?: number;
  query?: string;
  rangeContent?: string;
}

export interface SearchHighlightSegment {
  text: string;
  matched: boolean;
}

function isUtf8ContinuationByte(byte: number | undefined): boolean {
  return byte !== undefined && (byte & 0xc0) === 0x80;
}

function decodeJsonFragment(fragment: string): string {
  try {
    const decoded: unknown = JSON.parse(`"${fragment}"`);
    return typeof decoded === "string" ? decoded : fragment;
  } catch {
    return fragment;
  }
}

function rangesForLiteralQuery(
  message: string,
  query: string | undefined,
): [number, number][] | undefined {
  if (!query) return undefined;

  const caseSensitive = query.toLowerCase() !== query;
  const haystack = caseSensitive ? message : message.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const ranges: [number, number][] = [];
  let cursor = 0;

  while (cursor <= haystack.length - needle.length) {
    const start = haystack.indexOf(needle, cursor);
    if (start === -1) break;
    const end = start + needle.length;
    ranges.push([
      Buffer.byteLength(message.slice(0, start)),
      Buffer.byteLength(message.slice(0, end)),
    ]);
    cursor = end;
  }

  return ranges.length > 0 ? ranges : undefined;
}

function rangesForMessage(
  message: string,
  rawContent: string,
  rawRanges: readonly (readonly [number, number])[],
): [number, number][] | undefined {
  const rawBytes = Buffer.from(rawContent, "utf8");
  const ranges: [number, number][] = [];
  let cursor = 0;

  for (const [rawStart, rawEnd] of rawRanges) {
    const start = Math.max(0, Math.min(rawStart, rawBytes.length));
    const end = Math.max(start, Math.min(rawEnd, rawBytes.length));
    if (end === start) continue;

    const fragment = decodeJsonFragment(
      rawBytes.subarray(start, end).toString("utf8"),
    );
    if (!fragment) continue;

    const normalizedMessage = message.toLowerCase();
    const normalizedFragment = fragment.toLowerCase();
    let matchStart = message.indexOf(fragment, cursor);
    if (matchStart === -1) {
      matchStart = normalizedMessage.indexOf(normalizedFragment, cursor);
    }
    if (matchStart === -1) {
      matchStart = message.indexOf(fragment);
    }
    if (matchStart === -1) {
      matchStart = normalizedMessage.indexOf(normalizedFragment);
    }
    if (matchStart === -1) continue;

    const matchEnd = matchStart + fragment.length;
    const range: [number, number] = [
      Buffer.byteLength(message.slice(0, matchStart)),
      Buffer.byteLength(message.slice(0, matchEnd)),
    ];
    if (
      !ranges.some(([start, end]) => start === range[0] && end === range[1])
    ) {
      ranges.push(range);
    }
    cursor = Math.max(cursor, matchEnd);
  }

  return ranges.length > 0 ? ranges : undefined;
}

export function createMessageSearchPreview(
  rawContent: string,
  rawRanges: readonly (readonly [number, number])[],
  options: SearchPreviewOptions = {},
): SearchPreview | undefined {
  for (const message of messageTextsFromTraceContent(rawContent, true)) {
    const displayMessage = message.replace(/\s+/g, " ").trim();
    const messageRanges =
      rangesForLiteralQuery(displayMessage, options.query) ??
      rangesForMessage(
        displayMessage,
        options.rangeContent ?? rawContent,
        rawRanges,
      );
    if (messageRanges) {
      return createSearchPreview(displayMessage, messageRanges, options);
    }
  }
  return undefined;
}

export function createSearchPreview(
  content: string,
  ranges: readonly (readonly [number, number])[],
  options: SearchPreviewOptions = {},
): SearchPreview {
  const bytes = Buffer.from(content, "utf8");
  const normalizedRanges = ranges
    .map(
      ([start, end]) =>
        [
          Math.max(0, Math.min(start, bytes.length)),
          Math.max(0, Math.min(end, bytes.length)),
        ] as const,
    )
    .filter(([start, end]) => end > start)
    .sort(([left], [right]) => left - right);
  const firstMatch = normalizedRanges[0];
  if (!firstMatch) return { lineContent: content, matchRanges: [] };

  const maxContentBytes = Math.max(
    1,
    Math.floor(options.maxContentBytes ?? DEFAULT_MAX_CONTENT_BYTES),
  );
  if (bytes.length <= maxContentBytes) {
    return {
      lineContent: content,
      matchRanges: normalizedRanges.map(([start, end]) => [start, end]),
    };
  }

  const contextBeforeBytes = Math.max(
    0,
    Math.floor(options.contextBeforeBytes ?? DEFAULT_CONTEXT_BEFORE_BYTES),
  );
  let start = Math.max(0, firstMatch[0] - contextBeforeBytes);
  while (start < firstMatch[0] && isUtf8ContinuationByte(bytes[start])) {
    start += 1;
  }

  let end = Math.min(
    bytes.length,
    Math.max(start + maxContentBytes, firstMatch[1]),
  );
  while (end > firstMatch[1] && isUtf8ContinuationByte(bytes[end])) {
    end -= 1;
  }

  const hasPrefix = start > 0;
  const hasSuffix = end < bytes.length;
  const prefix = hasPrefix ? ELLIPSIS : "";
  const suffix = hasSuffix ? ELLIPSIS : "";
  const prefixBytes = Buffer.byteLength(prefix);
  const matchRanges = normalizedRanges.flatMap(([rangeStart, rangeEnd]) => {
    const visibleStart = Math.max(rangeStart, start);
    const visibleEnd = Math.min(rangeEnd, end);
    if (visibleEnd <= visibleStart) return [];
    return [
      [
        prefixBytes + visibleStart - start,
        prefixBytes + visibleEnd - start,
      ] as [number, number],
    ];
  });

  return {
    lineContent: `${prefix}${bytes.subarray(start, end).toString("utf8")}${suffix}`,
    matchRanges,
  };
}

export function splitSearchHighlight(
  content: string,
  ranges: readonly (readonly [number, number])[],
): SearchHighlightSegment[] {
  if (ranges.length === 0) return [{ text: content, matched: false }];

  const bytes = Buffer.from(content, "utf8");
  const normalizedRanges = ranges
    .map(
      ([start, end]) =>
        [
          Math.max(0, Math.min(start, bytes.length)),
          Math.max(0, Math.min(end, bytes.length)),
        ] as const,
    )
    .filter(([start, end]) => end > start)
    .sort(([left], [right]) => left - right);
  const segments: SearchHighlightSegment[] = [];
  let offset = 0;

  for (const [rangeStart, end] of normalizedRanges) {
    const start = Math.max(rangeStart, offset);
    if (end <= start) continue;

    if (start > offset) {
      segments.push({
        text: bytes.subarray(offset, start).toString("utf8"),
        matched: false,
      });
    }
    segments.push({
      text: bytes.subarray(start, end).toString("utf8"),
      matched: true,
    });
    offset = end;
  }

  if (offset < bytes.length) {
    segments.push({
      text: bytes.subarray(offset).toString("utf8"),
      matched: false,
    });
  }

  return segments.length > 0 ? segments : [{ text: content, matched: false }];
}
