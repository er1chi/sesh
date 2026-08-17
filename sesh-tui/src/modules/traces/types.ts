import type { Host } from "@/types";

export const traceAgents = [
  "pi",
  "claude",
  "codex",
  "cursor",
  "opencode",
] as const;

export type TraceAgent = (typeof traceAgents)[number];

const traceAgentSet = new Set<string>(traceAgents);

export function isTraceAgent(value: string): value is TraceAgent {
  return traceAgentSet.has(value);
}

export interface TraceLocation {
  agent: TraceAgent;
  name: string;
}

export interface FileTraceLocation extends TraceLocation {
  source: string;
  includes: string[];
}

export const traceLocations: FileTraceLocation[] = [
  {
    agent: "pi",
    name: "sessions",
    source: ".pi/agent/sessions",
    includes: ["*/", "*.jsonl"],
  },
  {
    agent: "claude",
    name: "projects",
    source: ".claude/projects",
    includes: ["*/", "*.jsonl"],
  },
  {
    agent: "codex",
    name: "sessions",
    source: ".codex/sessions",
    includes: ["*/", "*.jsonl"],
  },
  {
    agent: "codex",
    name: "archived-sessions",
    source: ".codex/archived_sessions",
    includes: ["*/", "*.jsonl"],
  },
  {
    agent: "cursor",
    name: "projects",
    source: ".cursor/projects",
    includes: [
      "*/",
      "*/agent-transcripts/*.jsonl",
      "*/agent-transcripts/*/*.jsonl",
    ],
  },
];

export interface TraceSyncOptions {
  passphrase?: string;
}

export interface TraceSyncResult {
  host: Host;
  destination: string;
  syncedLocations: TraceLocation[];
}

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export type CommandRunner = (
  command: string[],
  environment?: Record<string, string>,
) => Promise<CommandResult>;
