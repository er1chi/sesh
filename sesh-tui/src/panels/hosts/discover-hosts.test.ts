import { describe, expect, test } from "bun:test";
import { parseSshHosts } from "./discover-hosts";

describe("parseSshHosts", () => {
  test("returns concrete aliases declared directly in the config", () => {
    const hosts = parseSshHosts(`
      Include ~/.orbstack/ssh/config

      Host work staging *.internal !blocked
        HostName ssh.example.com
        User deploy
        Port 2200
        IdentityFile ~/.ssh/work_ed25519

      Host personal
        HostName personal.example.com
    `);

    expect(hosts).toEqual([
      {
        kind: "ssh",
        name: "work",
        detail: "ssh · deploy@ssh.example.com:2200",
        count: "—",
        address: "ssh.example.com",
        username: "deploy",
        port: 2200,
        identityFiles: ["~/.ssh/work_ed25519"],
      },
      {
        kind: "ssh",
        name: "staging",
        detail: "ssh · deploy@ssh.example.com:2200",
        count: "—",
        address: "ssh.example.com",
        username: "deploy",
        port: 2200,
        identityFiles: ["~/.ssh/work_ed25519"],
      },
      {
        kind: "ssh",
        name: "personal",
        detail: "ssh · personal.example.com",
        count: "—",
        address: "personal.example.com",
      },
    ]);
  });

  test("keeps aliases unique and ignores comments and Match blocks", () => {
    const hosts = parseSshHosts(`
      Host server # primary server
        User first

      Host server
        User second

      Match all
        HostName should-not-apply.example.com
    `);

    expect(hosts).toEqual([
      {
        kind: "ssh",
        name: "server",
        detail: "ssh · first@server",
        count: "—",
        address: "server",
        username: "first",
      },
    ]);
  });
});
