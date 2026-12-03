import { afterEach, describe, expect, mock, test } from "bun:test";
import type { Session } from "@/types";
import { testRender } from "@opentui/solid";
import type { AlertContext, AlertOptions } from "@tuiparts/dialog/solid";
import { TestRenderFixture } from "@tests/utils/test-render";

interface BindingConfig {
  target?: () => { id?: string } | undefined;
  commands?: Array<{ name: string; run: () => void }>;
}

const bindingFactories: Array<() => BindingConfig> = [];
const alertDialog = mock(async (_options: AlertOptions) => undefined);

const sessions: Session[] = Array.from({ length: 20 }, (_, index) => ({
  agent: "pi",
  color: "#ffffff",
  title: `Session ${index}`,
  source: "local",
  age: "1m",
  turns: "1",
  tracePath: `trace-${index}.jsonl`,
  relativePath: `trace-${index}.jsonl`,
  updatedAt: index,
}));

mock.module("@/hooks/use-active-focus", () => ({
  useActiveFocus: () => undefined,
}));
mock.module("@opentui/keymap/solid", () => ({
  useBindings: (factory: () => BindingConfig) => {
    bindingFactories.push(factory);
  },
}));
mock.module("@tuiparts/dialog/solid", () => ({
  useDialog: () => ({
    alert: alertDialog,
    prompt: async () => undefined,
  }),
}));
mock.module("./context/sessions", () => ({
  useSessions: () => ({
    sessions: () => sessions,
    query: () => "",
    setQuery: () => undefined,
    isLoading: () => false,
    error: () => undefined,
    titleFor: (session: Session) => session.title,
    workingDirectoryFor: () => "/project",
    availableAgentsFor: () => ["codex", "cursor", "pi"],
    loadAvailableAgents: () => undefined,
    loadMetadata: () => undefined,
  }),
}));

const { SessionsPanel } = await import("./sessions-panel");
const renderFixture = new TestRenderFixture();

afterEach(() => {
  renderFixture.destroy();
  bindingFactories.length = 0;
  alertDialog.mockClear();
});

async function renderPanel(active: "sessions" | "resume") {
  const setup = await testRender(
    () => (
      <box width={100} height={18}>
        <SessionsPanel active={active} />
      </box>
    ),
    { width: 100, height: 18 },
  );
  renderFixture.track(setup);
  await setup.renderOnce();
  return setup;
}

describe("SessionsPanel layout", () => {
  test("fills available space with rows while preserving the details footer", async () => {
    const testSetup = await renderPanel("sessions");

    const frame = testSetup.captureCharFrame();
    expect(frame).toContain("Session 10");
    expect(frame).not.toContain("Session 11");
    expect(frame).toContain("Started in pi on local");
    expect(frame).toContain("pi  ▾");
    expect(frame).toContain("Available agents: codex · cursor · pi");
  });

  test("launches the selected agent from the tab-focusable resume control", async () => {
    let testSetup = await renderPanel("resume");

    const resumeBinding = bindingFactories
      .map((factory) => factory())
      .find((binding) =>
        binding.commands?.some((command) => command.name === "resume.launch"),
      );
    expect(resumeBinding?.target?.()?.id).toBe("resume-control");

    resumeBinding?.commands
      ?.find((command) => command.name === "resume.launch")
      ?.run();
    expect(alertDialog).toHaveBeenCalledTimes(1);

    const options = alertDialog.mock.calls[0]?.[0];
    expect(options).toBeDefined();
    const ctx: AlertContext = {
      dialogId: "launch-test",
      dismiss: () => undefined,
    };
    renderFixture.destroy();
    testSetup = await testRender(options!.content(ctx), {
      width: 40,
      height: 4,
    });
    renderFixture.track(testSetup);
    await testSetup.renderOnce();

    expect(testSetup.captureCharFrame()).toContain("Launching session in pi");
  });
});
