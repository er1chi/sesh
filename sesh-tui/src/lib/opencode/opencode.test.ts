import { describe, expect, test } from "bun:test";
import { OpenCodeCli, type OpenCodeCommandRunner } from "./opencode";

describe("OpenCodeCli", () => {
  test("uses the OpenCode JSON session commands", async () => {
    const commands: string[][] = [];
    const runner: OpenCodeCommandRunner = async (command) => {
      commands.push(command);
      return {
        stdout: JSON.stringify([
          { id: "ses_one", directory: "/work/one", updated: 123 },
        ]),
        stderr: "",
        exitCode: 0,
      };
    };
    const client = new OpenCodeCli(runner);

    expect(await client.listSessions()).toEqual([
      { id: "ses_one", directory: "/work/one", updated: 123 },
    ]);
    expect(commands).toEqual([
      ["opencode", "session", "list", "--format", "json"],
    ]);
  });

  test("exports a session as JSON", async () => {
    const commands: string[][] = [];
    const runner: OpenCodeCommandRunner = async (command) => {
      commands.push(command);
      return { stdout: '{"info":{"id":"ses_one"}}\n', stderr: "", exitCode: 0 };
    };

    const output = await new OpenCodeCli(runner).exportSession("ses_one");

    expect(output).toBe('{"info":{"id":"ses_one"}}\n');
    expect(commands).toEqual([["opencode", "export", "ses_one"]]);
  });
});
