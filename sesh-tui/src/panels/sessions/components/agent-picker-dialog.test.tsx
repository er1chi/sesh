import { afterEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import type { PromptContext } from "@tuiparts/dialog/solid";
import { TestRenderFixture } from "@tests/utils/test-render";
import { AgentPickerDialog } from "./agent-picker-dialog";

const renderFixture = new TestRenderFixture();

afterEach(() => renderFixture.destroy());

describe("AgentPickerDialog", () => {
  test("initially selects the agent that created the session", async () => {
    const ctx: PromptContext<string> = {
      dialogId: "agent-picker-test",
      dismiss: () => undefined,
      resolve: () => undefined,
    };
    const testSetup = await testRender(
      () => (
        <AgentPickerDialog
          agents={["codex", "cursor", "pi"]}
          selectedAgent="pi"
          ctx={ctx}
        />
      ),
      { width: 30, height: 7 },
    );
    renderFixture.track(testSetup);
    await testSetup.renderOnce();

    const frame = testSetup.captureCharFrame();
    expect(frame).toContain("▶ pi");
    expect(frame).not.toContain("▶ codex");
  });
});
