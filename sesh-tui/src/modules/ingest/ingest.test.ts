import { afterEach, describe, expect, test } from "bun:test";
import { TemporaryDirectories } from "@tests/utils/temporary-directories";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Ingest } from "./ingest";
import type { NormalizedSession } from "./types";

const temporaryDirectories = new TemporaryDirectories("sesh-ingest-test-");

async function temporaryDirectory(): Promise<string> {
  return temporaryDirectories.create();
}

function jsonl(...records: unknown[]): string {
  return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
}

const piTrace = jsonl(
  {
    type: "session",
    id: "pi-session",
    version: 3,
    timestamp: "2026-04-28T14:00:00.000Z",
    cwd: "/work/pi-project",
  },
  {
    type: "model_change",
    id: "model",
    parentId: null,
    timestamp: "2026-04-28T14:00:01.000Z",
    provider: "openai",
    modelId: "gpt-test",
  },
  {
    type: "message",
    id: "user",
    parentId: "model",
    timestamp: "2026-04-28T14:00:02.000Z",
    message: {
      role: "user",
      content: [{ type: "text", text: "Fix the authentication test" }],
    },
  },
  {
    type: "message",
    id: "assistant-tool",
    parentId: "user",
    timestamp: "2026-04-28T14:00:03.000Z",
    message: {
      role: "assistant",
      model: "gpt-test",
      provider: "openai",
      stopReason: "toolUse",
      usage: {
        input: 10,
        output: 5,
        cacheRead: 2,
        cacheWrite: 1,
        totalTokens: 18,
        cost: { total: 0.01 },
      },
      content: [
        { type: "thinking", thinking: "Inspect the test first." },
        {
          type: "toolCall",
          id: "call-1",
          name: "bash",
          arguments: { command: "bun test auth" },
        },
      ],
    },
  },
  {
    type: "message",
    id: "tool-result",
    parentId: "assistant-tool",
    timestamp: "2026-04-28T14:00:04.000Z",
    message: {
      role: "toolResult",
      toolCallId: "call-1",
      toolName: "bash",
      isError: false,
      content: [{ type: "text", text: "1 pass" }],
    },
  },
  {
    type: "message",
    id: "assistant-final",
    parentId: "tool-result",
    timestamp: "2026-04-28T14:00:05.000Z",
    message: {
      role: "assistant",
      model: "gpt-test",
      provider: "openai",
      stopReason: "stop",
      usage: {
        input: 20,
        output: 8,
        cacheRead: 3,
        cacheWrite: 0,
        totalTokens: 31,
        cost: { total: 0.02 },
      },
      content: [{ type: "text", text: "Fixed and verified." }],
    },
  },
);

const codexTrace = jsonl(
  {
    type: "session_meta",
    timestamp: "2026-04-28T15:00:00.000Z",
    payload: {
      id: "codex-session",
      timestamp: "2026-04-28T15:00:00.000Z",
      cwd: "/work/codex-project",
      cli_version: "1.2.3",
      model_provider: "openai",
      git: {
        repository_url: "https://example.com/repo.git",
        commit_hash: "abc123",
      },
      dynamic_tools: [{ name: "shell", input_schema: { type: "object" } }],
    },
  },
  {
    type: "turn_context",
    timestamp: "2026-04-28T15:00:01.000Z",
    payload: { model: "codex-test" },
  },
  {
    type: "event_msg",
    timestamp: "2026-04-28T15:00:02.000Z",
    payload: { type: "task_started" },
  },
  {
    type: "response_item",
    timestamp: "2026-04-28T15:00:03.000Z",
    payload: {
      type: "message",
      id: "developer",
      role: "developer",
      content: [{ type: "input_text", text: "Follow repository rules." }],
    },
  },
  {
    type: "response_item",
    timestamp: "2026-04-28T15:00:04.000Z",
    payload: {
      type: "message",
      id: "user",
      role: "user",
      content: [{ type: "input_text", text: "Add the export button" }],
    },
  },
  {
    type: "event_msg",
    timestamp: "2026-04-28T15:00:04.000Z",
    payload: { type: "user_message", message: "Add the export button" },
  },
  {
    type: "response_item",
    timestamp: "2026-04-28T15:00:05.000Z",
    payload: {
      type: "reasoning",
      id: "reasoning",
      summary: [{ type: "summary_text", text: "Inspect the toolbar." }],
    },
  },
  {
    type: "response_item",
    timestamp: "2026-04-28T15:00:06.000Z",
    payload: {
      type: "function_call",
      id: "tool",
      call_id: "call-1",
      name: "read",
      arguments: '{"path":"src/toolbar.tsx"}',
    },
  },
  {
    type: "response_item",
    timestamp: "2026-04-28T15:00:07.000Z",
    payload: {
      type: "function_call_output",
      id: "result",
      call_id: "call-1",
      output: "toolbar contents",
    },
  },
  {
    type: "response_item",
    timestamp: "2026-04-28T15:00:08.000Z",
    payload: {
      type: "message",
      id: "assistant",
      role: "assistant",
      phase: "final_answer",
      content: [{ type: "output_text", text: "Implemented." }],
    },
  },
  {
    type: "event_msg",
    timestamp: "2026-04-28T15:00:09.000Z",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: 100,
          output_tokens: 20,
          cached_input_tokens: 40,
          reasoning_output_tokens: 5,
          total_tokens: 120,
        },
      },
    },
  },
  {
    type: "event_msg",
    timestamp: "2026-04-28T15:00:10.000Z",
    payload: { type: "task_complete" },
  },
);

const claudeTrace = jsonl(
  {
    type: "system",
    subtype: "init",
    uuid: "init",
    parentUuid: null,
    sessionId: "claude-session",
    timestamp: "2026-04-28T16:00:00.000Z",
    cwd: "/work/claude-project",
    version: "2.1.0",
    model: "claude-test",
    tools: ["Read", "Bash"],
  },
  {
    type: "user",
    uuid: "user",
    parentUuid: "init",
    sessionId: "claude-session",
    timestamp: "2026-04-28T16:00:01.000Z",
    message: { role: "user", content: "Fix the Claude trace" },
  },
  {
    type: "assistant",
    uuid: "assistant-tool",
    parentUuid: "user",
    sessionId: "claude-session",
    timestamp: "2026-04-28T16:00:02.000Z",
    message: {
      role: "assistant",
      model: "claude-test",
      stop_reason: "tool_use",
      usage: {
        input_tokens: 20,
        output_tokens: 5,
        cache_read_input_tokens: 10,
        cache_creation_input_tokens: 2,
      },
      content: [
        { type: "thinking", thinking: "Inspect it." },
        {
          type: "tool_use",
          id: "tool-1",
          name: "Read",
          input: { file_path: "trace.ts" },
        },
      ],
    },
  },
  {
    type: "user",
    uuid: "tool-result",
    parentUuid: "assistant-tool",
    sessionId: "claude-session",
    timestamp: "2026-04-28T16:00:03.000Z",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tool-1",
          content: "trace contents",
        },
      ],
    },
  },
  {
    type: "assistant",
    uuid: "assistant-final",
    parentUuid: "tool-result",
    sessionId: "claude-session",
    timestamp: "2026-04-28T16:00:04.000Z",
    message: {
      role: "assistant",
      model: "claude-test",
      stop_reason: "end_turn",
      usage: { input_tokens: 30, output_tokens: 8 },
      content: [{ type: "text", text: "Fixed." }],
    },
  },
);

const cursorTrace = jsonl(
  {
    role: "user",
    message: {
      content: [{ type: "text", text: "Fix the Cursor trace" }],
    },
  },
  {
    role: "assistant",
    message: {
      content: [
        { type: "text", text: "I will inspect it." },
        { type: "tool_use", name: "Read", input: { path: "trace.ts" } },
      ],
    },
  },
  { type: "turn_ended", status: "success" },
);

const openCodeTrace = JSON.stringify({
  info: {
    id: "opencode-session",
    version: "1.15.10",
    directory: "/work/opencode-project",
    cost: 0.04,
    model: { id: "opencode-test", providerID: "openrouter" },
    tokens: {
      input: 100,
      output: 20,
      reasoning: 5,
      cache: { read: 40, write: 2 },
    },
    time: { created: 1777392000000, updated: 1777392010000 },
  },
  messages: [
    {
      info: {
        id: "user-message",
        role: "user",
        time: { created: 1777392001000 },
      },
      parts: [{ id: "user-part", type: "text", text: "Fix OpenCode" }],
    },
    {
      info: {
        id: "assistant-message",
        role: "assistant",
        modelID: "opencode-test",
        providerID: "openrouter",
        finish: "stop",
        time: { created: 1777392002000, completed: 1777392009000 },
      },
      parts: [
        { id: "reasoning", type: "reasoning", text: "Inspect it." },
        {
          id: "tool",
          type: "tool",
          tool: "read",
          callID: "call-1",
          state: {
            status: "completed",
            input: { path: "trace.ts" },
            output: "trace contents",
            time: { start: 1777392003000, end: 1777392004000 },
          },
        },
        { id: "answer", type: "text", text: "Fixed." },
      ],
    },
  ],
});

afterEach(() => temporaryDirectories.cleanup());

function expectToolSession(
  session: NormalizedSession,
  sessionId: string,
  prompt: string,
  workingDirectory: string,
  callId: string,
  toolName: string,
): void {
  expect(session.session_id).toBe(sessionId);
  expect(session.task).toMatchObject({
    prompt,
    working_directory: workingDirectory,
  });
  expect(session.events.map((event) => event.kind)).toEqual([
    "user",
    "assistant",
    "tool_call",
    "tool_result",
    "assistant",
  ]);
  expect(session.events[2]).toMatchObject({ call_id: callId, name: toolName });
  expect(session.outcome.status).toBe("completed");
}

describe("Ingest", () => {
  test("normalizes a Pi trace into ordered canonical events", () => {
    const session = new Ingest().normalizePi(piTrace, "/traces/pi.jsonl");

    expect(session.schema_version).toBe("sesh.session.v1");
    expectToolSession(
      session,
      "pi-session",
      "Fix the authentication test",
      "/work/pi-project",
      "call-1",
      "bash",
    );
    expect(session.source).toMatchObject({
      path: "/traces/pi.jsonl",
      format: "pi",
    });
    expect(session.source.sha256).toHaveLength(64);
    expect(session.source.raw).toBe(piTrace);

    expect(session.events.map((event) => event.sequence)).toEqual([
      0, 1, 2, 3, 4,
    ]);
    expect(session.events[2]?.arguments).toEqual({ command: "bun test auth" });
    expect(session.usage).toEqual({
      input_tokens: 30,
      output_tokens: 13,
      cached_input_tokens: 5,
      cache_write_input_tokens: 1,
      total_tokens: 49,
      cost: 0.03,
    });
    expect(session.metadata).toMatchObject({
      agent: "pi",
      model: "gpt-test",
      provider: "openai",
      started_at: "2026-04-28T14:00:00.000Z",
      finished_at: "2026-04-28T14:00:05.000Z",
    });
  });

  test("preserves every Pi branch and its parent relationships", () => {
    const trace = jsonl(
      {
        type: "session",
        id: "branched",
        timestamp: "2026-04-28T14:00:00.000Z",
      },
      {
        type: "message",
        id: "user",
        parentId: null,
        message: {
          role: "user",
          content: [{ type: "text", text: "Original prompt" }],
        },
      },
      {
        type: "message",
        id: "abandoned",
        parentId: "user",
        message: {
          role: "assistant",
          stopReason: "stop",
          content: [{ type: "text", text: "Abandoned response" }],
        },
      },
      {
        type: "message",
        id: "branch-user",
        parentId: "user",
        message: {
          role: "user",
          content: [{ type: "text", text: "Try another approach" }],
        },
      },
      {
        type: "message",
        id: "current",
        parentId: "branch-user",
        message: {
          role: "assistant",
          stopReason: "stop",
          content: [{ type: "text", text: "Current response" }],
        },
      },
    );

    const session = new Ingest().normalizePi(trace);

    expect(
      session.events.map(({ content, source_id, parent_id }) => ({
        content,
        source_id,
        parent_id,
      })),
    ).toEqual([
      {
        content: "Original prompt",
        source_id: "user",
        parent_id: undefined,
      },
      {
        content: "Abandoned response",
        source_id: "abandoned",
        parent_id: "user",
      },
      {
        content: "Try another approach",
        source_id: "branch-user",
        parent_id: "user",
      },
      {
        content: "Current response",
        source_id: "current",
        parent_id: "branch-user",
      },
    ]);
  });

  test("normalizes Codex messages, reasoning, tools, usage, and outcome", () => {
    const session = new Ingest().normalizeCodex(
      codexTrace,
      "/traces/codex.jsonl",
    );

    expect(session.session_id).toBe("codex-session");
    expect(session.task).toEqual({
      prompt: "Add the export button",
      repository: "https://example.com/repo.git",
      revision: "abc123",
      working_directory: "/work/codex-project",
    });
    expect(session.events.map((event) => event.kind)).toEqual([
      "system",
      "user",
      "assistant",
      "tool_call",
      "tool_result",
      "assistant",
    ]);
    expect(session.events[2]).toMatchObject({
      channel: "analysis",
      content: "Inspect the toolbar.",
    });
    expect(session.events[3]).toMatchObject({
      call_id: "call-1",
      name: "read",
      arguments: { path: "src/toolbar.tsx" },
    });
    expect(session.outcome.status).toBe("completed");
    expect(session.usage).toEqual({
      input_tokens: 100,
      output_tokens: 20,
      cached_input_tokens: 40,
      cache_write_input_tokens: undefined,
      reasoning_output_tokens: 5,
      total_tokens: 120,
    });
    expect(session.metadata).toMatchObject({
      agent: "codex",
      agent_version: "1.2.3",
      model: "codex-test",
      provider: "openai",
    });
  });

  test("normalizes Claude branches, tool results, usage, and outcome", () => {
    const session = new Ingest().normalizeClaude(
      claudeTrace,
      "/traces/claude.jsonl",
    );

    expectToolSession(
      session,
      "claude-session",
      "Fix the Claude trace",
      "/work/claude-project",
      "tool-1",
      "Read",
    );
    expect(session.events[2]?.arguments).toEqual({ file_path: "trace.ts" });
    expect(session.usage).toEqual({
      input_tokens: 50,
      output_tokens: 13,
      cached_input_tokens: 10,
      cache_write_input_tokens: 2,
      total_tokens: 75,
    });
    expect(session.metadata).toMatchObject({
      agent: "claude",
      agent_version: "2.1.0",
      model: "claude-test",
      tools: ["Read", "Bash"],
    });
  });

  test("preserves Claude source order and sidechain relationships", () => {
    const trace = jsonl(
      {
        type: "user",
        uuid: "user",
        sessionId: "claude-branched",
        message: { role: "user", content: "Original prompt" },
      },
      {
        type: "summary",
        uuid: "summary",
        parentUuid: "user",
        summary: "Compacted context",
      },
      {
        type: "assistant",
        uuid: "sidechain",
        parentUuid: "user",
        isSidechain: true,
        message: {
          role: "assistant",
          stop_reason: "end_turn",
          content: [{ type: "text", text: "Alternative response" }],
        },
      },
    );

    const session = new Ingest().normalizeClaude(trace);

    expect(session.events).toMatchObject([
      { sequence: 0, source_id: "user", content: "Original prompt" },
      {
        sequence: 1,
        source_id: "summary",
        parent_id: "user",
        name: "compaction",
        content: "Compacted context",
      },
      {
        sequence: 2,
        source_id: "sidechain",
        parent_id: "user",
        content: "Alternative response",
        extras: { sidechain: true },
      },
    ]);
  });

  test("normalizes Cursor transcript messages and synthesized tool ids", () => {
    const session = new Ingest().normalizeCursor(
      cursorTrace,
      "/traces/cursor-session.jsonl",
    );

    expect(session.session_id).toBe("cursor-session");
    expect(session.task.prompt).toBe("Fix the Cursor trace");
    expect(session.events).toMatchObject([
      { sequence: 0, kind: "user", content: "Fix the Cursor trace" },
      { sequence: 1, kind: "assistant", content: "I will inspect it." },
      {
        sequence: 2,
        kind: "tool_call",
        call_id: "cursor-1-1",
        name: "Read",
        arguments: { path: "trace.ts" },
      },
    ]);
    expect(session.outcome.status).toBe("completed");
    expect(session.metadata.agent).toBe("cursor");
  });

  test("normalizes OpenCode JSON exports and completed tool states", () => {
    const session = new Ingest().normalizeOpenCode(
      openCodeTrace,
      "/traces/opencode-session.json",
    );

    expectToolSession(
      session,
      "opencode-session",
      "Fix OpenCode",
      "/work/opencode-project",
      "call-1",
      "read",
    );
    expect(session.events[2]?.arguments).toEqual({ path: "trace.ts" });
    expect(session.events[3]).toMatchObject({
      call_id: "call-1",
      name: "read",
      content: "trace contents",
      error: false,
    });
    expect(session.usage).toEqual({
      input_tokens: 100,
      output_tokens: 20,
      cached_input_tokens: 40,
      cache_write_input_tokens: 2,
      reasoning_output_tokens: 5,
      total_tokens: 125,
      cost: 0.04,
    });
    expect(session.metadata).toMatchObject({
      agent: "opencode",
      agent_version: "1.15.10",
      model: "opencode-test",
      provider: "openrouter",
    });
  });

  test("normalizes OpenCode v2 messages and tool results", () => {
    const content = JSON.stringify({
      info: { id: "ses_v2", location: { directory: "/work/v2" } },
      messages: [
        {
          id: "user",
          type: "user",
          time: { created: 1777406657000 },
          text: "Fix v2",
        },
        {
          id: "assistant",
          type: "assistant",
          time: { created: 1777406658000 },
          model: { id: "model-v2", providerID: "provider-v2" },
          finish: "stop",
          content: [
            {
              type: "reasoning",
              text: "Inspect first.",
              time: { created: 1777406658001 },
            },
            {
              type: "tool",
              id: "call-v2",
              name: "read",
              time: { created: 1777406658002, completed: 1777406658003 },
              state: {
                status: "completed",
                input: { path: "trace.ts" },
                content: [{ type: "text", text: "file contents" }],
              },
            },
            { type: "text", text: "Fixed." },
          ],
        },
      ],
    });
    const session = new Ingest().normalizeOpenCode(
      content,
      "/traces/ses_v2.json",
    );
    expect(session.task).toMatchObject({
      prompt: "Fix v2",
      working_directory: "/work/v2",
    });
    expect(session.events).toMatchObject([
      { kind: "user", content: "Fix v2" },
      {
        kind: "assistant",
        channel: "analysis",
        content: "Inspect first.",
        timestamp: new Date(1777406658001).toISOString(),
      },
      {
        kind: "tool_call",
        call_id: "call-v2",
        name: "read",
        arguments: { path: "trace.ts" },
      },
      {
        kind: "tool_result",
        call_id: "call-v2",
        content: "file contents",
        error: false,
        timestamp: new Date(1777406658003).toISOString(),
      },
      { kind: "assistant", content: "Fixed." },
    ]);
    expect(session.outcome.status).toBe("completed");
    expect(session.metadata).toMatchObject({
      model: "model-v2",
      provider: "provider-v2",
    });
  });

  test("writes all supported traces to one JSONL and reports bad files", async () => {
    const root = await temporaryDirectory();
    const piPath = join(root, "local", "pi", "sessions", "pi.jsonl");
    const codexPath = join(
      root,
      "local",
      "codex",
      "archived-sessions",
      "codex.jsonl",
    );
    const claudePath = join(
      root,
      "local",
      "claude",
      "projects",
      "claude.jsonl",
    );
    const cursorPath = join(
      root,
      "local",
      "cursor",
      "projects",
      "project",
      "agent-transcripts",
      "cursor-session",
      "cursor-session.jsonl",
    );
    const openCodePath = join(
      root,
      "local",
      "opencode",
      "project",
      "opencode-session.json",
    );
    const geminiPath = join(root, "local", "gemini", "tmp", "unsupported.json");
    const badPath = join(root, "work", "pi", "sessions", "bad.jsonl");
    await Promise.all(
      [
        piPath,
        claudePath,
        codexPath,
        cursorPath,
        openCodePath,
        geminiPath,
        badPath,
      ].map((path) => mkdir(join(path, ".."), { recursive: true })),
    );
    await Promise.all([
      Bun.write(piPath, piTrace),
      Bun.write(claudePath, claudeTrace),
      Bun.write(codexPath, codexTrace),
      Bun.write(cursorPath, cursorTrace),
      Bun.write(openCodePath, openCodeTrace),
      Bun.write(geminiPath, '{"messages":[]}'),
      Bun.write(badPath, "not json\n"),
    ]);
    const outputPath = join(root, "training", "sessions.jsonl");

    const result = await new Ingest({ root }).ingest(outputPath);
    const lines = (await Bun.file(outputPath).text()).trim().split("\n");
    const sessions = lines.map((line) => JSON.parse(line));

    expect(result).toEqual({
      outputPath,
      written: 5,
      skipped: 1,
      errors: [
        {
          path: badPath,
          message: `${badPath} has invalid JSON at line 1`,
        },
      ],
    });
    expect(sessions.map((session) => session.session_id).sort()).toEqual([
      "claude-session",
      "codex-session",
      "cursor-session",
      "opencode-session",
      "pi-session",
    ]);
  });
});
