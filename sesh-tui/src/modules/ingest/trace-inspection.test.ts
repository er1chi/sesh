import { describe, expect, test } from "bun:test";
import { inspectTraceContent } from "./trace-inspection";

const titleFromTracePrefix = (content: string, complete = false) =>
  inspectTraceContent(content, complete).title;
const metadataFromTracePrefix = (content: string, complete = false) =>
  inspectTraceContent(content, complete);

describe("titleFromTracePrefix", () => {
  test("uses the first user message in JSONL traces", () => {
    const content = [
      JSON.stringify({
        type: "session",
        id: "one",
        cwd: "/Users/c1re/Developer/projects/sesh",
      }),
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
    expect(metadataFromTracePrefix(content).workingDirectory).toBe(
      "/Users/c1re/Developer/projects/sesh",
    );
  });

  test("uses the first Codex user_message payload", () => {
    const content = [
      JSON.stringify({
        type: "session_meta",
        payload: { cwd: "/Users/c1re/Developer/projects/sesh" },
      }),
      JSON.stringify({
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "Injected context" }],
        },
      }),
      JSON.stringify({
        type: "event_msg",
        payload: {
          type: "user_message",
          message: "Investigate the flaky test",
        },
      }),
      JSON.stringify({
        type: "event_msg",
        payload: { type: "user_message", message: "A later follow-up" },
      }),
    ].join("\n");

    expect(metadataFromTracePrefix(content)).toEqual({
      title: "Investigate the flaky test",
      workingDirectory: "/Users/c1re/Developer/projects/sesh",
      messages: [
        "Injected context",
        "Investigate the flaky test",
        "A later follow-up",
      ],
    });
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

  test("reads OpenCode v2 user text and session locations", () => {
    const content = JSON.stringify({
      info: { location: { directory: "/work/v2" } },
      messages: [
        { type: "user", text: "Fix v2 compatibility" },
        { type: "assistant", content: [{ type: "text", text: "Done." }] },
      ],
    });
    expect(metadataFromTracePrefix(content, true)).toEqual({
      title: "Fix v2 compatibility",
      workingDirectory: "/work/v2",
      messages: ["Fix v2 compatibility", "Done."],
    });
  });

  test("reads OpenCode exports", () => {
    const content = JSON.stringify({
      info: { directory: "/Users/alice/work" },
      messages: [
        {
          info: { role: "assistant" },
          parts: [{ type: "text", text: "How can I help?" }],
        },
        {
          info: { role: "user" },
          parts: [{ type: "text", text: "Add OpenCode syncing" }],
        },
      ],
    });

    expect(metadataFromTracePrefix(content, true)).toEqual({
      title: "Add OpenCode syncing",
      workingDirectory: "/Users/alice/work",
      messages: ["How can I help?", "Add OpenCode syncing"],
    });
  });
});
