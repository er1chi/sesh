export const APP_NAME = "sesh";
export const APP_HEIGHT = 25;

export type Zone = "search" | "toolbar" | "sources" | "sessions" | "resume";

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

export interface SessionSource {
  status: "online" | "offline";
  name: string;
  detail: string;
  count: string;
}

export interface Session {
  agent: string;
  color: string;
  title: string;
  source: string;
  age: string;
  turns: string;
  path: string;
}

export const sources: SessionSource[] = [
  {
    status: "online",
    name: "This Mac",
    detail: "local · ~/Library/…",
    count: "128",
  },
  {
    status: "online",
    name: "work-mac",
    detail: "ssh · work-mac",
    count: "84",
  },
  {
    status: "online",
    name: "gpu-box",
    detail: "ssh · dev@gpu-01",
    count: "35",
  },
  {
    status: "offline",
    name: "home-server",
    detail: "ssh · home",
    count: "—",
  },
];

export const sessions: Session[] = [
  {
    agent: "pi",
    color: colors.blue,
    title: "Refactor auth middleware",
    source: "This Mac",
    age: "2m",
    turns: "42",
    path: "~/Developer/acme",
  },
  {
    agent: "codex",
    color: colors.green,
    title: "Investigate flaky CI",
    source: "work-mac",
    age: "18m",
    turns: "27",
    path: "~/work/platform",
  },
  {
    agent: "claude",
    color: colors.purple,
    title: "Design event pipeline",
    source: "gpu-box",
    age: "1h",
    turns: "61",
    path: "~/src/events",
  },
  {
    agent: "pi",
    color: colors.blue,
    title: "Ship v2 migration",
    source: "This Mac",
    age: "3h",
    turns: "18",
    path: "~/Developer/sdk",
  },
  {
    agent: "codex",
    color: colors.green,
    title: "Review billing changes",
    source: "work-mac",
    age: "1d",
    turns: "33",
    path: "~/work/billing",
  },
];
