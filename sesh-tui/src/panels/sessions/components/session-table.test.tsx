import { afterEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { SessionRow } from "./session-row";
import { SessionTableHeader } from "./session-table-header";

let testSetup: Awaited<ReturnType<typeof testRender>> | undefined;

afterEach(() => {
  testSetup?.renderer.destroy();
  testSetup = undefined;
});

describe("session table layout", () => {
  test("aligns headers with row columns", async () => {
    testSetup = await testRender(
      () => (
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
      ),
      { width: 100, height: 2 },
    );
    await testSetup.renderOnce();

    const [header = "", row = ""] = testSetup.captureCharFrame().split("\n");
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
    testSetup = await testRender(
      () => (
        <box width={100} height={2} flexDirection="column">
          <SessionRow {...session} title="Short title" />
          <SessionRow
            {...session}
            title={`Long title ${"with more content ".repeat(12)}`}
          />
        </box>
      ),
      { width: 100, height: 2 },
    );
    await testSetup.renderOnce();

    const [shortRow = "", longRow = ""] = testSetup
      .captureCharFrame()
      .split("\n");
    expect(longRow.indexOf("pi")).toBe(shortRow.indexOf("pi"));
    expect(longRow.indexOf("Long title")).toBe(shortRow.indexOf("Short title"));
    expect(longRow.indexOf("local")).toBe(shortRow.indexOf("local"));
    expect(longRow.indexOf("1m")).toBe(shortRow.indexOf("1m"));
  });
});
