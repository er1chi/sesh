import type { TraceAgent } from "../../traces/types";
import type { TraceInspection } from "../trace-inspection";
import { ClaudeTraceAdapter } from "./claude";
import { CodexTraceAdapter } from "./codex";
import { CursorTraceAdapter } from "./cursor";
import { OpenCodeTraceAdapter } from "./opencode";
import { PiTraceAdapter } from "./pi";
import type { TraceAdapter } from "./trace-adapter";

const adapters = {
  pi: new PiTraceAdapter(),
  claude: new ClaudeTraceAdapter(),
  codex: new CodexTraceAdapter(),
  cursor: new CursorTraceAdapter(),
  opencode: new OpenCodeTraceAdapter(),
} satisfies Record<TraceAgent, TraceAdapter>;

export function traceAdapterForAgent(agent: TraceAgent): TraceAdapter {
  return adapters[agent];
}

export function traceAdapterForPath(path: string): TraceAdapter | undefined {
  return Object.values(adapters).find((adapter) => adapter.matchesPath(path));
}

export function inspectTrace(
  path: string,
  content: string,
  completeJsonDocument = false,
): TraceInspection {
  return (
    traceAdapterForPath(path)?.inspect(content, completeJsonDocument) ?? {
      messages: [],
    }
  );
}
