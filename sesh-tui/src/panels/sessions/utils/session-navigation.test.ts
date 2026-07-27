import { describe, expect, test } from "bun:test";
import { moveSessionIndex } from "./session-navigation";

describe("moveSessionIndex", () => {
  test("stays at the final session instead of looping", () => {
    let selected = 0;
    for (let step = 0; step < 20; step += 1) {
      selected = moveSessionIndex(selected, 1, 12);
    }

    expect(selected).toBe(11);
  });

  test("can return to and remain at the first session", () => {
    let selected = 11;
    for (let step = 0; step < 20; step += 1) {
      selected = moveSessionIndex(selected, -1, 12);
    }

    expect(selected).toBe(0);
  });
});
