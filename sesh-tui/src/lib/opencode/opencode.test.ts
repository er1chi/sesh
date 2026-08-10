import { describe, expect, test } from "bun:test";
import { Opencode } from "./opencode";

describe("Opencode", () => {
  test("uses the OpenCode JSON session commands", async () => {
    const commands: string[][] = [];
    const runner = async (command: string[]) => {
      commands.push(command);
      return {
        stdout: JSON.stringify([
          {
            id: "ses_one",
            directory: "/work/one",
            updated: 123,
            title: "Session one",
          },
        ]),
        stderr: "",
        exitCode: 0,
      };
    };
    const client = new Opencode(runner);

    expect(await client.listSessions()).toEqual([
      { id: "ses_one", directory: "/work/one", updated: 123 },
    ]);
    expect(commands).toEqual([
      ["opencode", "session", "list", "--format", "json"],
    ]);
  });

  test("rejects session summaries that do not match the schema", async () => {
    const runner = async () => ({
      stdout: JSON.stringify([
        {
          id: "ses_one",
          directory: "/work/one",
          updated: Number.MAX_SAFE_INTEGER + 1,
        },
      ]),
      stderr: "",
      exitCode: 0,
    });

    expect(new Opencode(runner).listSessions()).rejects.toThrow(
      "Invalid OpenCode session at index 0",
    );
  });

  test("exports a session as JSON", async () => {
    const commands: string[][] = [];
    const runner = async (command: string[]) => {
      commands.push(command);
      return { stdout: '{"info":{"id":"ses_one"}}\n', stderr: "", exitCode: 0 };
    };

    const output = await new Opencode(runner).exportSession("ses_one");

    expect(output).toBe('{"info":{"id":"ses_one"}}\n');
    expect(commands).toEqual([["opencode", "export", "ses_one"]]);
  });
});
