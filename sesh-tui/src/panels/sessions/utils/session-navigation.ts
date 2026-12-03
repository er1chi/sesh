import { wrapIndex, type NavigationDirection } from "@/utils/navigation";

export function moveSessionIndex(
  index: number,
  direction: NavigationDirection,
  sessionCount: number,
): number {
  if (sessionCount <= 0) return 0;
  return wrapIndex(index + direction, sessionCount);
}
