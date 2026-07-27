import { describe, expect, test } from "bun:test";
import { titleFromTracePrefix } from "./session-title";

describe("titleFromTracePrefix", () => {
  test("uses the first user message in JSONL traces", () => {
    const content = [
      JSON.stringify({ type: "session", id: "one" }),
      JSON.stringify({
        type: "message",
        message: { role: "assistant", content: "How can I help?" },
      }),
      JSON.stringify({
        type: "message",
        message: { role: "user", content: "Fix the session title please" },
      }),
    ].join("\n");

    expect(titleFromTracePrefix(content)).toBe("Fix the session title please");
  });

  test("reads nested Codex payload messages", () => {
    const content = JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "Investigate the flaky test" }],
      },
    });

    expect(titleFromTracePrefix(content)).toBe("Investigate the flaky test");
  });

  test("reads complete JSON conversation documents", () => {
    const content = JSON.stringify({
      messages: [
        { role: "model", content: "Hello" },
        { role: "user", content: "Explain this repository" },
      ],
    });

    expect(titleFromTracePrefix(content, true)).toBe("Explain this repository");
  });
});
