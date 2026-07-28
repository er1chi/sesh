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
