import type { Host } from "@/types";

export const syncedTraceAgents = [
  "pi",
  "claude",
  "codex",
  "cursor",
  "gemini",
  "opencode",
] as const;

export type SyncedTraceAgent = (typeof syncedTraceAgents)[number];

export interface TraceLocation {
  agent: SyncedTraceAgent;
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
    includes: ["*/", "*/agent-transcripts/*.jsonl"],
  },
  {
    agent: "gemini",
    name: "tmp",
    source: ".gemini/tmp",
    includes: ["*/", "*/chats/*.json"],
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
