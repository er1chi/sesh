import type { TraceAgent } from "@/modules/traces/types";

export const APP_NAME = "sesh";
export const APP_HEIGHT = 30;

export type Zone =
  | "search"
  | "toolbar"
  | "hosts"
  | "sessions"
  | "agent-picker"
  | "resume";

export const colors = {
  blue: "#7aa2f7",
  green: "#9ece6a",
  purple: "#bb9af7",
  yellow: "#e0af68",
  foreground: "#c0caf5",
  muted: "#6b7280",
  dim: "#565f89",
  border: "#3b4261",
  selected: "#24283b",
} as const;

export interface Host {
  kind: "local" | "ssh";
  name: string;
  detail: string;
  count: string;
  address?: string;
  username?: string;
  port?: number;
  identityFiles?: string[];
}

export function hostKey(host: Host): string {
  return `${host.kind}:${host.name}`;
}

export interface SessionSearchMatch {
  lineNumber: number;
  lineContent: string;
  matchRanges: [number, number][];
}

export interface Session {
  agent: TraceAgent;
  color: string;
  title: string;
  source: string;
  age: string;
  turns: string;
  tracePath: string;
  relativePath: string;
  updatedAt: number;
  searchMatch?: SessionSearchMatch;
}
