import { describe, expect, test } from "bun:test";
import { Opencode } from "./opencode";

describe("Opencode", () => {
  test("uses the OpenCode JSON session commands", async () => {
    const commands: string[][] = [];
    const runner = async (command: string[]) => {
      commands.push(command);
      return {
        stdout:
          command[1] === "--version"
            ? "1.2.0"
            : JSON.stringify([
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
      ["opencode", "--version"],
      ["opencode", "session", "list", "--format", "json"],
    ]);
  });

  test("rejects session summaries that do not match the schema", async () => {
    const runner = async (command: string[]) => ({
      stdout:
        command[1] === "--version"
          ? "1.2.0"
          : JSON.stringify([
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
    const runner = async (command: string[]) => {
      if (command[1] === "--version")
        return { stdout: "1.2.0", stderr: "", exitCode: 0 };
      expect(command).toEqual(["opencode", "export", "ses_one"]);
      return { stdout: '{"info":{"id":"ses_one"}}\n', stderr: "", exitCode: 0 };
    };

    const output = await new Opencode(runner).exportSession("ses_one");

    expect(output).toBe('{"info":{"id":"ses_one"}}\n');
  });

  test("lists all v2 projects with pagination and uses the v2 export command", async () => {
    const commands: string[][] = [];
    const runner = async (command: string[]) => {
      commands.push(command);
      let stdout: string;
      if (command[1] === "--version") stdout = "opencode v2.1.2";
      else if (command[2] === "export")
        stdout = '{"info":{"id":"ses_one"},"messages":[]}';
      else {
        expect(command.slice(0, 3)).toEqual(["opencode", "api", "get"]);
        const url = new URL(command[3]!, "http://localhost");
        expect(url.searchParams.get("limit")).toBe("1000");
        const second = url.searchParams.get("cursor") === "next-page";
        stdout = JSON.stringify({
          data: [
            {
              id: second ? "ses_two" : "ses_one",
              location: { directory: second ? "/work/two" : "/work/one" },
              time: { updated: 123 },
            },
          ],
          cursor: { next: second ? null : "next-page" },
        });
      }
      return { stdout, stderr: "", exitCode: 0 };
    };
    const client = new Opencode(runner);
    const sessions = await client.listSessions();
    expect(
      sessions.map((session) => [
        session.id,
        session.directory,
        session.updated,
      ]),
    ).toEqual([
      ["ses_one", "/work/one", 123],
      ["ses_two", "/work/two", 123],
    ]);
    expect(JSON.parse(await client.exportSession("ses_one")).info.id).toBe(
      "ses_one",
    );
    expect(commands.at(-1)).toEqual([
      "opencode",
      "session",
      "export",
      "ses_one",
    ]);
    expect(
      commands.filter((command) => command[1] === "--version"),
    ).toHaveLength(1);
  });

  test("reports an actionable error for an incompatible background service", async () => {
    const runner = async (command: string[]) =>
      command[1] === "--version"
        ? { stdout: "opencode v2.1.2", stderr: "", exitCode: 0 }
        : {
            stdout: "",
            stderr:
              "Background service uses an incompatible health protocol. Update this client or explicitly restart the service.",
            exitCode: 1,
          };
    await expect(new Opencode(runner).listSessions()).rejects.toThrow(
      "Run 'opencode service restart' on this host.",
    );
  });

  test("rejects malformed v2 pages instead of treating missing sessions as deletions", async () => {
    const runner = async (command: string[]) => ({
      stdout:
        command[1] === "--version"
          ? "opencode v2.1.2"
          : '{"data":[],"cursor":null}',
      stderr: "",
      exitCode: 0,
    });
    await expect(new Opencode(runner).listSessions()).rejects.toThrow(
      "invalid session page",
    );
  });

  test("rejects repeated v2 pagination cursors", async () => {
    const runner = async (command: string[]) => ({
      stdout:
        command[1] === "--version"
          ? "opencode v2.1.2"
          : '{"data":[],"cursor":{"next":"repeat"}}',
      stderr: "",
      exitCode: 0,
    });
    await expect(new Opencode(runner).listSessions()).rejects.toThrow(
      "repeated session cursor",
    );
  });
});
