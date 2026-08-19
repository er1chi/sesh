import { type } from "arktype";
import type { TraceAgent } from "../traces/types";

export const SCHEMA_VERSION = "sesh.session.v1" as const;

export const jsonValue = type("string | number | boolean | null | object.json");
export const jsonRecord = type({
  "[string]": "string | number | boolean | null | object.json",
}).narrow((value) => !Array.isArray(value));

export type JsonValue = typeof jsonValue.infer;
export type JsonRecord = typeof jsonRecord.infer;
export type IngestAgent = TraceAgent;

export type NormalizedEventKind =
  | "system"
  | "user"
  | "assistant"
  | "tool_call"
  | "tool_result";

export interface NormalizedAttachment {
  mime_type?: string;
  data: string;
}

export interface NormalizedEvent {
  sequence: number;
  kind: NormalizedEventKind;
  timestamp?: string;
  source_id?: string;
  parent_id?: string;
  content?: string;
  channel?: "analysis" | "final";
  model?: string;
  call_id?: string;
  name?: string;
  arguments?: JsonValue;
  exit_code?: number;
  error?: boolean;
  attachments?: NormalizedAttachment[];
  extras?: JsonRecord;
}

export type NormalizedEventDraft = Omit<NormalizedEvent, "sequence">;

export interface NormalizedUsage {
  input_tokens?: number;
  output_tokens?: number;
  cached_input_tokens?: number;
  cache_write_input_tokens?: number;
  reasoning_output_tokens?: number;
  total_tokens?: number;
  cost?: number;
}

export type NormalizedOutcomeStatus =
  | "completed"
  | "failed"
  | "aborted"
  | "truncated";

export interface NormalizedSession {
  schema_version: typeof SCHEMA_VERSION;
  session_id: string;
  source: {
    path: string;
    format: IngestAgent;
    version?: string;
    sha256: string;
    raw: string;
  };
  task: {
    prompt: string;
    repository?: string;
    revision?: string;
    working_directory?: string;
  };
  events: NormalizedEvent[];
  outcome: {
    status: NormalizedOutcomeStatus;
    reward?: number;
    reward_source?: string;
  };
  usage?: NormalizedUsage;
  metadata: {
    started_at?: string;
    finished_at?: string;
    agent: IngestAgent;
    agent_version?: string;
    model?: string;
    provider?: string;
    tools?: JsonValue[];
  };
}

export interface NormalizationDraft {
  sessionId: string;
  sourceVersion?: string;
  task?: Omit<NormalizedSession["task"], "prompt"> & { prompt?: string };
  events: NormalizedEventDraft[];
  outcome: NormalizedSession["outcome"];
  usage?: NormalizedUsage;
  metadata?: Omit<NormalizedSession["metadata"], "agent">;
}

export interface IngestError {
  path: string;
  message: string;
}

export interface IngestResult {
  outputPath: string;
  written: number;
  skipped: number;
  errors: IngestError[];
}

export interface IngestOptions {
  root?: string;
  outputPath?: string;
}

export interface I_Ingest {
  ingest(outputPath?: string): Promise<IngestResult>;
  normalizePi(content: string, sourcePath?: string): NormalizedSession;
  normalizeClaude(content: string, sourcePath?: string): NormalizedSession;
  normalizeCodex(content: string, sourcePath?: string): NormalizedSession;
  normalizeCursor(content: string, sourcePath?: string): NormalizedSession;
  normalizeOpenCode(content: string, sourcePath?: string): NormalizedSession;
}
