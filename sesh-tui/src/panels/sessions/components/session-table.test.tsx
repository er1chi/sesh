import { afterEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { TestRenderFixture } from "@tests/utils/test-render";
import { SessionRow } from "./session-row";
import { SessionTableHeader } from "./session-table-header";

const renderFixture = new TestRenderFixture();

afterEach(() => renderFixture.destroy());

async function renderTable(
  content: Parameters<typeof testRender>[0],
): Promise<string> {
  const setup = await testRender(content, { width: 100, height: 2 });
  renderFixture.track(setup);
  await setup.renderOnce();
  return setup.captureCharFrame();
}

describe("session table layout", () => {
  test("aligns headers with row columns", async () => {
    const frame = await renderTable(() => (
      <box width={100} height={2} flexDirection="column">
        <SessionTableHeader />
        <SessionRow
          agent="pi"
          color="#ffffff"
          title="Example session"
          source="local"
          age="1m"
          turns="1"
          tracePath="trace.jsonl"
          relativePath="trace.jsonl"
          updatedAt={0}
        />
      </box>
    ));

    const [header = "", row = ""] = frame.split("\n");
    expect(header.indexOf("AGENT")).toBe(row.indexOf("pi"));
    expect(header.indexOf("SESSION")).toBe(row.indexOf("Example session"));
    expect(header.indexOf("SOURCE")).toBe(row.indexOf("local"));
    expect(header.indexOf("UPDATED")).toBe(row.indexOf("1m"));
  });

  test("keeps columns aligned for long search previews", async () => {
    const session = {
      agent: "pi" as const,
      color: "#ffffff",
      source: "local",
      age: "1m",
      turns: "1",
      tracePath: "trace.jsonl",
      relativePath: "trace.jsonl",
      updatedAt: 0,
    };
    const frame = await renderTable(() => (
      <box width={100} height={2} flexDirection="column">
        <SessionRow {...session} title="Short title" />
        <SessionRow
          {...session}
          title={`Long title ${"with more content ".repeat(12)}`}
        />
      </box>
    ));

    const [shortRow = "", longRow = ""] = frame.split("\n");
    expect(longRow.indexOf("pi")).toBe(shortRow.indexOf("pi"));
    expect(longRow.indexOf("Long title")).toBe(shortRow.indexOf("Short title"));
    expect(longRow.indexOf("local")).toBe(shortRow.indexOf("local"));
    expect(longRow.indexOf("1m")).toBe(shortRow.indexOf("1m"));
  });
});
