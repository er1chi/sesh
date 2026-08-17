import { inspectTraceContent } from "@/modules/ingest/trace-inspection";
import { describe, expect, test } from "bun:test";
import {
  createMessageSearchPreview as createPreview,
  createSearchPreview,
  type SearchPreviewOptions,
  splitSearchHighlight,
} from "./search-highlight";

function createMessageSearchPreview(
  content: string,
  ranges: readonly (readonly [number, number])[],
  options: SearchPreviewOptions = {},
) {
  return createPreview(
    inspectTraceContent(content, true).messages,
    content,
    ranges,
    options,
  );
}

describe("createMessageSearchPreview", () => {
  test("renders only message content from a JSON trace line", () => {
    const line = JSON.stringify({
      type: "message",
      message: { role: "user", content: "Please fix NEEDLE now" },
    });
    const start = Buffer.from(line).indexOf("NEEDLE");

    expect(createMessageSearchPreview(line, [[start, start + 6]])).toEqual({
      lineContent: "Please fix NEEDLE now",
      matchRanges: [[11, 17]],
    });
  });

  test("maps fragmented fuzzy matches into decoded message content", () => {
    const line = JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "The highlighted result" }],
      },
    });
    const start = Buffer.from(line).indexOf("highlighted");

    expect(
      createMessageSearchPreview(line, [
        [start, start + 2],
        [start + 4, start + 11],
      ]),
    ).toEqual({
      lineContent: "The highlighted result",
      matchRanges: [
        [4, 6],
        [8, 15],
      ],
    });
  });

  test("keeps a content match when the same text appears in JSON fields", () => {
    const line = JSON.stringify({
      type: "message",
      message: { role: "user", content: "This message is useful" },
    });
    const bytes = Buffer.from(line);
    const ranges: [number, number][] = [];
    let start = bytes.indexOf("message");
    while (start !== -1) {
      ranges.push([start, start + 7]);
      start = bytes.indexOf("message", start + 7);
    }

    expect(createMessageSearchPreview(line, ranges)).toEqual({
      lineContent: "This message is useful",
      matchRanges: [[5, 12]],
    });
  });

  test("finds a literal query when fff omits ranges from a truncated line", () => {
    const line = JSON.stringify({
      type: "message",
      message: {
        role: "user",
        content: `${"x".repeat(600)} NEEDLE at the end`,
      },
    });

    const preview = createMessageSearchPreview(line, [], { query: "NEEDLE" });

    expect(preview?.lineContent).toContain("NEEDLE at the end");
    expect(preview?.matchRanges).toHaveLength(1);
  });

  test("extracts message content from complete conversation documents", () => {
    const document = JSON.stringify({
      messages: [
        { role: "user", content: "First message" },
        { role: "model", content: "The highlighted result" },
      ],
    });
    const matchedLine = '"content": "The highlighted result"';
    const start = Buffer.from(matchedLine).indexOf("highlighted");

    expect(
      createMessageSearchPreview(document, [[start, start + 11]], {
        rangeContent: matchedLine,
      }),
    ).toEqual({
      lineContent: "The highlighted result",
      matchRanges: [[4, 15]],
    });
  });

  test("ignores Pi tool-result output containing the query", () => {
    const line = JSON.stringify({
      type: "message",
      message: {
        role: "toolResult",
        toolName: "bash",
        content: [
          {
            type: "text",
            text: '{"sessions":[{"title":"add some height to the app"}]}',
          },
        ],
      },
    });
    const start = Buffer.from(line).indexOf("height");

    expect(
      createMessageSearchPreview(line, [[start, start + 6]]),
    ).toBeUndefined();
  });

  test("ignores matches in JSON fields instead of message content", () => {
    const line = JSON.stringify({
      type: "message",
      message: { role: "user", content: "An unrelated message" },
    });
    const start = Buffer.from(line).indexOf("role");

    expect(
      createMessageSearchPreview(line, [[start, start + 4]]),
    ).toBeUndefined();
  });
});

describe("createSearchPreview", () => {
  test("truncates long lines around the first match", () => {
    const content = "0123456789abcdefghijNEEDLEklmnopqrstuvwxyz";

    expect(
      createSearchPreview(content, [[20, 26]], {
        maxContentBytes: 20,
        contextBeforeBytes: 5,
      }),
    ).toEqual({
      lineContent: "…fghijNEEDLEklmnopqrs…",
      matchRanges: [[8, 14]],
    });
  });

  test("does not split UTF-8 characters at the preview boundaries", () => {
    const content = "xxxxxxxx🔎NEEDLEyyyyyyyy";

    expect(
      createSearchPreview(content, [[12, 18]], {
        maxContentBytes: 10,
        contextBeforeBytes: 1,
      }),
    ).toEqual({
      lineContent: "…NEEDLEyyyy…",
      matchRanges: [[3, 9]],
    });
  });
});

describe("splitSearchHighlight", () => {
  test("marks matching portions of a title", () => {
    expect(splitSearchHighlight("before match after", [[7, 12]])).toEqual([
      { text: "before ", matched: false },
      { text: "match", matched: true },
      { text: " after", matched: false },
    ]);
  });

  test("interprets match ranges as UTF-8 byte offsets", () => {
    const content = "🔎 found";
    const start = Buffer.byteLength("🔎 ");

    expect(splitSearchHighlight(content, [[start, start + 5]])).toEqual([
      { text: "🔎 ", matched: false },
      { text: "found", matched: true },
    ]);
  });

  test("returns the whole title when there are no matches", () => {
    expect(splitSearchHighlight("session title", [])).toEqual([
      { text: "session title", matched: false },
    ]);
  });
});
