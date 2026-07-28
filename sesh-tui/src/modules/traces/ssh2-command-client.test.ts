import { afterEach, describe, expect, test } from "bun:test";
import type { Host } from "@/types";
import { Server, utils } from "ssh2";
import { connectSshCommandClient } from "./ssh2-command-client";

let server: Server | undefined;

afterEach(async () => {
  if (!server) return;
  await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

describe("connectSshCommandClient", () => {
  test("runs commands with the PATH from the remote interactive login shell", async () => {
    const commands: string[] = [];
    const hostKey = utils.generateKeyPairSync("ed25519").private;
    server = new Server({ hostKeys: [hostKey] }, (connection) => {
      connection
        .on("authentication", (context) => {
          if (
            context.method === "password" &&
            context.username === "alice" &&
            context.password === "secret"
          ) {
            context.accept();
          } else {
            context.reject();
          }
        })
        .on("ready", () => {
          connection.on("session", (accept) => {
            const session = accept();
            session.on("exec", (acceptExec, _reject, info) => {
              commands.push(info.command);
              const stream = acceptExec();
              if (info.command.includes("__SESH_PATH__")) {
                stream.write("shell startup output\n");
                stream.write("__SESH_PATH__/remote/opencode/bin:/usr/bin\n");
              } else {
                if (info.command.includes('"$SHELL" -lc')) {
                  stream.write("login shell output\n");
                }
                stream.write('[{"id":"ses_remote"}]\n');
              }
              stream.exit(0);
              stream.end();
            });
          });
        });
    });

    const port = await new Promise<number>((resolve) => {
      server!.listen(0, "127.0.0.1", function (this: Server) {
        const address = this.address();
        if (typeof address === "object" && address) resolve(address.port);
      });
    });
    const host: Host = {
      kind: "ssh",
      name: "test",
      detail: "ssh · alice@127.0.0.1",
      count: "—",
      address: "127.0.0.1",
      username: "alice",
      port,
      identityFiles: [],
    };

    const client = await connectSshCommandClient(host, "secret");
    const result = await client.run([
      "opencode",
      "session",
      "list",
      "--format",
      "json",
    ]);
    await client.close();

    expect(result).toEqual({
      stdout: '[{"id":"ses_remote"}]\n',
      stderr: "",
      exitCode: 0,
    });
    expect(commands).toHaveLength(2);
    expect(commands[0]).toContain('"$SHELL" -lic');
    expect(commands[1]).not.toContain('"$SHELL" -lc');
    expect(commands[1]).toContain("/remote/opencode/bin:/usr/bin");
    expect(commands[1]).toContain("opencode");
    expect(commands[1]).toContain("session");
    expect(commands[1]).toContain("list");
  });
});
