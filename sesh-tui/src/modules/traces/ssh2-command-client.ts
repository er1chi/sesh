import type { Host } from "@/types";
import { readFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import {
  Client,
  utils,
  type AnyAuthMethod,
  type ClientChannel,
  type ConnectConfig,
  type ParsedKey,
} from "ssh2";
import type { CommandResult } from "./types";

const REMOTE_PATH_MARKER = "__SESH_PATH__";
const defaultIdentityFiles = ["id_ed25519", "id_ecdsa", "id_rsa"].map(
  (name) => join(homedir(), ".ssh", name),
);

export interface SshCommandClient {
  run(command: string[]): Promise<CommandResult>;
  close(): Promise<void>;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

async function loadIdentityKeys(
  paths: string[],
  passphrase?: string,
): Promise<ParsedKey[]> {
  const keys: ParsedKey[] = [];

  for (const path of paths) {
    let content: Buffer;
    try {
      content = await readFile(expandHome(path));
    } catch {
      continue;
    }

    let parsed = utils.parseKey(content);
    if (parsed instanceof Error && passphrase) {
      parsed = utils.parseKey(content, passphrase);
    }
    if (!(parsed instanceof Error)) keys.push(parsed);
  }

  return keys;
}

async function authenticationMethods(
  host: Host,
  username: string,
  passphrase?: string,
): Promise<AnyAuthMethod[]> {
  const methods: AnyAuthMethod[] = [{ type: "none", username }];
  const agent = process.env.SSH_AUTH_SOCK;
  if (agent) methods.push({ type: "agent", username, agent });

  const identityFiles = host.identityFiles ?? defaultIdentityFiles;
  for (const key of await loadIdentityKeys(identityFiles, passphrase)) {
    methods.push({ type: "publickey", username, key });
  }

  if (passphrase) {
    methods.push({
      type: "password",
      username,
      password: passphrase,
    });
    methods.push({
      type: "keyboard-interactive",
      username,
      prompt: (_name, _instructions, _language, prompts, finish) =>
        finish(prompts.map(() => passphrase)),
    });
  }

  return methods;
}

function execute(client: Client, command: string): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const rejectOnce = (error: Error) => {
      if (settled) return;
      settled = true;
      client.off("error", rejectOnce);
      reject(error);
    };
    client.once("error", rejectOnce);

    client.exec(command, (error, stream: ClientChannel) => {
      if (error) {
        rejectOnce(error);
        return;
      }

      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      stream.on("data", (chunk: Buffer | string) => {
        stdout.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      stream.stderr.on("data", (chunk: Buffer | string) => {
        stderr.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      stream.on("error", rejectOnce);
      stream.on("close", (exitCode: number | null) => {
        if (settled) return;
        settled = true;
        client.off("error", rejectOnce);
        resolve({
          stdout: Buffer.concat(stdout).toString("utf8"),
          stderr: Buffer.concat(stderr).toString("utf8"),
          exitCode: exitCode ?? 1,
        });
      });
    });
  });
}

async function discoverRemotePath(client: Client): Promise<string> {
  const probe = `printf '\\n${REMOTE_PATH_MARKER}%s\\n' "$PATH"`;
  const result = await execute(
    client,
    `exec "$SHELL" -lic ${shellQuote(probe)}`,
  );
  if (result.exitCode !== 0) {
    throw new Error(
      result.stderr.trim() || "Could not load the remote login environment",
    );
  }

  const pathLine = result.stdout
    .split(/\r?\n/)
    .findLast((line) => line.startsWith(REMOTE_PATH_MARKER));
  const path = pathLine?.slice(REMOTE_PATH_MARKER.length);
  if (!path) throw new Error("The remote login shell did not provide PATH");
  return path;
}

class ConnectedSshCommandClient implements SshCommandClient {
  private closed = false;

  constructor(
    private readonly client: Client,
    private readonly remotePath: string,
  ) {
    client.on("error", () => {
      // Active commands attach their own rejecting listener. This listener
      // prevents an idle connection error from becoming an uncaught exception.
    });
    client.once("close", () => {
      this.closed = true;
    });
  }

  run(command: string[]): Promise<CommandResult> {
    const commandText = `export PATH=${shellQuote(this.remotePath)}; ${command.map(shellQuote).join(" ")}`;
    return execute(this.client, commandText);
  }

  close(): Promise<void> {
    if (this.closed) return Promise.resolve();

    return new Promise((resolve) => {
      this.client.once("close", resolve);
      this.client.end();
    });
  }
}

export async function connectSshCommandClient(
  host: Host,
  passphrase?: string,
): Promise<SshCommandClient> {
  if (host.kind !== "ssh") {
    throw new Error("An SSH command client requires a remote host");
  }

  const client = new Client();
  const username = host.username ?? userInfo().username;
  const config: ConnectConfig = {
    host: host.address ?? host.name,
    port: host.port ?? 22,
    username,
    readyTimeout: 10_000,
    keepaliveInterval: 10_000,
    authHandler: await authenticationMethods(host, username, passphrase),
  };

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    client.once("error", onError);
    client.once("ready", () => {
      client.off("error", onError);
      resolve();
    });
    client.connect(config);
  });

  // The host key was already checked by the OpenSSH connection test before a
  // host is marked connected. ssh2 is used here only for the command channel.
  try {
    const remotePath = await discoverRemotePath(client);
    return new ConnectedSshCommandClient(client, remotePath);
  } catch (error) {
    client.end();
    throw error;
  }
}
