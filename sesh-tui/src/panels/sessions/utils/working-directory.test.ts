import { describe, expect, test } from "bun:test";
import { displayWorkingDirectory } from "./working-directory";

describe("displayWorkingDirectory", () => {
  test("abbreviates Unix home directories", () => {
    expect(displayWorkingDirectory("/Users/c1re/Developer/projects/sesh")).toBe(
      "~/Developer/projects/sesh",
    );
    expect(displayWorkingDirectory("/home/c1re/projects/sesh")).toBe(
      "~/projects/sesh",
    );
  });

  test("preserves paths outside a home directory", () => {
    expect(displayWorkingDirectory("/workspace/sesh")).toBe("/workspace/sesh");
  });

  test("uses a placeholder when metadata is unavailable", () => {
    expect(displayWorkingDirectory(undefined)).toBe("—");
  });
});
