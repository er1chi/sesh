import type { NavigationDirection } from "@/utils/navigation";

export function moveSessionIndex(
  index: number,
  direction: NavigationDirection,
  sessionCount: number,
): number {
  if (sessionCount <= 0) return 0;
  return Math.min(Math.max(index + direction, 0), sessionCount - 1);
}
