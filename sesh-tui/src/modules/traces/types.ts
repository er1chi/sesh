export const agentDirs = [
  ".amp",
  ".claude",
  ".cline",
  ".codex",
  ".continue",
  ".cursor",
  ".gemini",
  ".hermes",
  ".kiro",
  ".openclaw",
  ".opencode",
  ".pi",
  ".roo",
  ".windsurf",
] as const;

export type AgentDir = (typeof agentDirs)[number];
