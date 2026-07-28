import { afterEach, describe, expect, test } from "bun:test";
import type { Host } from "@/types";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SshConfig } from "./ssh-config";

const temporaryDirectories: string[] = [];

async function configFixture(contents?: string): Promise<{
  config: SshConfig;
  path: string;
}> {
  const directory = await mkdtemp(join(tmpdir(), "sesh-ssh-config-test-"));
  temporaryDirectories.push(directory);
  const path = join(directory, ".ssh", "config");
  if (contents !== undefined) {
    await Bun.write(path, contents);
  }
  return { config: new SshConfig(path), path };
}

function sshHost(overrides: Partial<Host> = {}): Host {
  return {
    kind: "ssh",
    name: "work",
    detail: "ssh · deploy@ssh.example.com:2200",
    count: "—",
    address: "ssh.example.com",
    username: "deploy",
    port: 2200,
    identityFiles: ["~/.ssh/work_ed25519"],
    ...overrides,
  };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("SshConfig.parseConfig", () => {
  test("returns concrete aliases declared directly in the config", async () => {
    const { config } = await configFixture(`
Include ~/.orbstack/ssh/config

Host work staging *.internal !blocked
  HostName ssh.example.com
  User deploy
  Port 2200
  IdentityFile ~/.ssh/work_ed25519

Host personal
  HostName personal.example.com
`);

    expect(await config.parseConfig()).toEqual([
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

  test("keeps aliases unique and ignores comments and Match blocks", async () => {
    const { config } = await configFixture(`
Host server # primary server
  User first

Host server
  User second

Match all
  HostName should-not-apply.example.com
`);

    expect(await config.parseConfig()).toEqual([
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

  test("returns an empty list when the config does not exist", async () => {
    const { config } = await configFixture();
    expect(await config.parseConfig()).toEqual([]);
  });
});

describe("SshConfig.create", () => {
  test("creates the SSH directory and appends a serialized host", async () => {
    const { config, path } = await configFixture();

    await config.create(sshHost());

    expect(await readFile(path, "utf8")).toBe(`Host work
  HostName ssh.example.com
  User deploy
  Port 2200
  IdentityFile ~/.ssh/work_ed25519
`);
    expect(await config.parseConfig()).toEqual([sshHost()]);
  });

  test("preserves existing content and rejects duplicate aliases", async () => {
    const { config, path } = await configFixture(`# Personal machine
Host personal
  HostName personal.example.com
`);

    await config.create(sshHost());
    const updated = await readFile(path, "utf8");
    expect(updated).toStartWith(`# Personal machine
Host personal
  HostName personal.example.com

Host work
`);
    await expect(config.create(sshHost())).rejects.toThrow(
      "SSH host already exists: work",
    );
  });
});

describe("SshConfig.update", () => {
  test("replaces the matching block and can rename its alias", async () => {
    const { config, path } = await configFixture(`Host work
  HostName old.example.com
  User old-user

Host personal
  HostName personal.example.com
`);

    await config.update(
      "work",
      sshHost({
        name: "production",
        address: "new.example.com",
        username: "release",
        port: 22,
        identityFiles: [],
      }),
    );

    expect(await readFile(path, "utf8")).toBe(`Host production
  HostName new.example.com
  User release
  Port 22

Host personal
  HostName personal.example.com
`);
    expect((await config.parseConfig()).map((host) => host.name)).toEqual([
      "production",
      "personal",
    ]);
  });

  test("rejects missing and shared-alias blocks", async () => {
    const { config } = await configFixture(`Host work staging
  HostName ssh.example.com
`);

    await expect(config.update("missing", sshHost())).rejects.toThrow(
      "SSH host does not exist: missing",
    );
    await expect(config.update("work", sshHost())).rejects.toThrow(
      "SSH host belongs to an ambiguous Host block: work",
    );
  });
});

describe("SshConfig.delete", () => {
  test("removes only the matching host block", async () => {
    const { config, path } = await configFixture(`# Managed by the user

Host work
  HostName ssh.example.com

Host personal
  HostName personal.example.com
`);

    await config.delete("work");

    const updated = await readFile(path, "utf8");
    expect(updated).toContain("# Managed by the user");
    expect(updated).not.toContain("Host work");
    expect(updated).toContain("Host personal");
    expect((await config.parseConfig()).map((host) => host.name)).toEqual([
      "personal",
    ]);
  });

  test("rejects deletion of a shared-alias block", async () => {
    const { config } = await configFixture(`Host work staging
  HostName ssh.example.com
`);

    await expect(config.delete("work")).rejects.toThrow(
      "SSH host belongs to an ambiguous Host block: work",
    );
  });
});
