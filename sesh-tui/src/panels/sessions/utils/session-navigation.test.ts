import { describe, expect, test } from "bun:test";
import { moveSessionIndex } from "./session-navigation";

describe("moveSessionIndex", () => {
  test("wraps from the final session to the first", () => {
    expect(moveSessionIndex(11, 1, 12)).toBe(0);
  });

  test("wraps from the first session to the final", () => {
    expect(moveSessionIndex(0, -1, 12)).toBe(11);
  });

  test("returns zero when there are no sessions", () => {
    expect(moveSessionIndex(0, 1, 0)).toBe(0);
  });
});
