import { isTraceAgent, type TraceAgent } from "@/modules/traces/types";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

export function hostDirectoryFromRelativePath(
  relativePath: string,
): string | undefined {
  const hostDirectory = relativePath
    .replaceAll("\\", "/")
    .split("/")
    .filter(Boolean)[0];
  return hostDirectory && hostDirectory !== "." && hostDirectory !== ".."
    ? hostDirectory
    : undefined;
}

export async function discoverAvailableAgents(
  mirrorRoot: string,
  hostDirectory: string,
): Promise<TraceAgent[]> {
  try {
    const entries = await readdir(join(mirrorRoot, hostDirectory), {
      withFileTypes: true,
    });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter(isTraceAgent)
      .sort((left, right) => left.localeCompare(right));
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") {
      return [];
    }
    throw cause;
  }
}
