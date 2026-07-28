import type { Host } from "@/types";
import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

interface ParsedHost {
  alias: string;
  hostname?: string;
  user?: string;
  port?: string;
  identityFiles: string[];
}

interface Directive {
  key: string;
  values: string[];
  start: number;
}

interface HostBlock {
  aliases: string[];
  start: number;
  end: number;
}

function stripComment(line: string): string {
  let quote: '"' | "'" | undefined;

  for (let index = 0; index < line.length; index++) {
    const character = line[index];

    if (character === "\\") {
      index++;
      continue;
    }

    if (character === '"' || character === "'") {
      quote = quote === character ? undefined : (quote ?? character);
      continue;
    }

    if (character === "#" && !quote) return line.slice(0, index);
  }

  return line;
}

function tokenize(value: string): string[] {
  const tokens: string[] = [];
  const pattern = /"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^\s]+)/g;

  for (const match of value.matchAll(pattern)) {
    const token = match[1] ?? match[2] ?? match[3];
    if (token) tokens.push(token.replace(/\\([\\"' ])/g, "$1"));
  }

  return tokens;
}

function isConcreteAlias(alias: string): boolean {
  return (
    !alias.startsWith("!") &&
    !alias.includes("*") &&
    !alias.includes("?") &&
    !alias.includes("[")
  );
}

function parseDirectives(config: string): Directive[] {
  const directives: Directive[] = [];
  let start = 0;

  while (start < config.length) {
    const newline = config.indexOf("\n", start);
    const end = newline === -1 ? config.length : newline + 1;
    const rawLine = config.slice(start, newline === -1 ? end : newline);
    const line = stripComment(rawLine.replace(/\r$/, "")).trim();
    const directive = line.match(/^([^\s=]+)\s*(?:=\s*)?(.*)$/);

    if (directive) {
      directives.push({
        key: directive[1]?.toLowerCase() ?? "",
        values: tokenize(directive[2] ?? ""),
        start,
      });
    }

    start = end;
  }

  return directives;
}

function findHostBlocks(config: string, directives: Directive[]): HostBlock[] {
  const blocks: HostBlock[] = [];
  let current: Omit<HostBlock, "end"> | undefined;

  for (const directive of directives) {
    if (directive.key !== "host" && directive.key !== "match") continue;

    if (current) {
      blocks.push({ ...current, end: directive.start });
      current = undefined;
    }

    if (directive.key === "host") {
      current = { aliases: directive.values, start: directive.start };
    }
  }

  if (current) blocks.push({ ...current, end: config.length });
  return blocks;
}

function toHost(host: ParsedHost): Host {
  const address = host.hostname ?? host.alias;
  const destination = `${host.user ? `${host.user}@` : ""}${address}${host.port && host.port !== "22" ? `:${host.port}` : ""}`;

  return {
    kind: "ssh",
    name: host.alias,
    detail: `ssh · ${destination}`,
    count: "—",
    address,
    ...(host.user ? { username: host.user } : {}),
    ...(host.port ? { port: Number(host.port) } : {}),
    ...(host.identityFiles.length > 0
      ? { identityFiles: host.identityFiles }
      : {}),
  };
}

function parseHosts(directives: Directive[]): Host[] {
  const parsedHosts: ParsedHost[] = [];
  const hostsByAlias = new Map<string, ParsedHost>();
  let currentHosts: ParsedHost[] = [];

  for (const directive of directives) {
    if (directive.key === "host") {
      currentHosts = directive.values
        .filter(isConcreteAlias)
        .map((alias) => {
          const existing = hostsByAlias.get(alias);
          if (existing) return existing;

          const host: ParsedHost = { alias, identityFiles: [] };
          hostsByAlias.set(alias, host);
          parsedHosts.push(host);
          return host;
        });
      continue;
    }

    if (directive.key === "match") {
      currentHosts = [];
      continue;
    }

    // Included files are deliberately outside this module's ownership. Only
    // hosts declared directly in the configured file are returned or mutated.
    if (directive.key === "include") continue;

    const value = directive.values[0];
    if (!value) continue;

    for (const host of currentHosts) {
      if (directive.key === "hostname" && host.hostname === undefined) {
        host.hostname = value;
      } else if (directive.key === "user" && host.user === undefined) {
        host.user = value;
      } else if (directive.key === "port" && host.port === undefined) {
        host.port = value;
      } else if (directive.key === "identityfile") {
        host.identityFiles.push(value);
      }
    }
  }

  return parsedHosts.map(toHost);
}

function validateValue(name: string, value: string): void {
  if (!value.trim()) throw new Error(`${name} cannot be empty`);
  if (/[\r\n]/.test(value)) throw new Error(`${name} cannot contain a newline`);
}

function validateHost(host: Host): void {
  if (host.kind !== "ssh") throw new Error("SSH config only accepts SSH hosts");
  validateValue("Host name", host.name);

  if (!isConcreteAlias(host.name) || /[\s#'"\\]/.test(host.name)) {
    throw new Error(`Host name is not a concrete SSH alias: ${host.name}`);
  }

  if (host.address !== undefined) validateValue("Host address", host.address);
  if (host.username !== undefined) validateValue("Host username", host.username);
  if (
    host.port !== undefined &&
    (!Number.isInteger(host.port) || host.port < 1 || host.port > 65_535)
  ) {
    throw new Error("Host port must be an integer between 1 and 65535");
  }

  for (const identityFile of host.identityFiles ?? []) {
    validateValue("Identity file", identityFile);
  }
}

function formatValue(value: string): string {
  if (/^[^\s#'"\\]+$/.test(value)) return value;
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function serializeHost(host: Host, newline: string): string {
  const lines = [`Host ${host.name}`];
  if (host.address && host.address !== host.name) {
    lines.push(`  HostName ${formatValue(host.address)}`);
  }
  if (host.username) lines.push(`  User ${formatValue(host.username)}`);
  if (host.port !== undefined) lines.push(`  Port ${host.port}`);
  for (const identityFile of host.identityFiles ?? []) {
    lines.push(`  IdentityFile ${formatValue(identityFile)}`);
  }
  return lines.join(newline);
}

function newlineFor(config: string): string {
  return config.includes("\r\n") ? "\r\n" : "\n";
}

function matchingBlocks(blocks: HostBlock[], hostName: string): HostBlock[] {
  return blocks.filter(
    (block) =>
      block.aliases.includes(hostName) && isConcreteAlias(hostName),
  );
}

function mutableBlock(blocks: HostBlock[], hostName: string): HostBlock {
  const matches = matchingBlocks(blocks, hostName);
  if (matches.length === 0) {
    throw new Error(`SSH host does not exist: ${hostName}`);
  }
  if (matches.length > 1 || matches[0]?.aliases.length !== 1) {
    throw new Error(`SSH host belongs to an ambiguous Host block: ${hostName}`);
  }
  return matches[0];
}

export class SshConfig {
  private readonly configPath: string;
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(configPath = join(homedir(), ".ssh", "config")) {
    this.configPath = configPath;
  }

  async create(host: Host): Promise<void> {
    return this.enqueueMutation(async () => {
      validateHost(host);
      const config = await this.readConfig();
      const directives = parseDirectives(config);
      const blocks = findHostBlocks(config, directives);
      if (matchingBlocks(blocks, host.name).length > 0) {
        throw new Error(`SSH host already exists: ${host.name}`);
      }

      const newline = newlineFor(config);
      const separator = config.length === 0
        ? ""
        : config.endsWith(`${newline}${newline}`)
          ? ""
          : config.endsWith(newline)
            ? newline
            : `${newline}${newline}`;
      const updated = `${config}${separator}${serializeHost(host, newline)}${newline}`;
      await this.writeConfig(updated);
    });
  }

  async update(hostName: string, host: Host): Promise<void> {
    return this.enqueueMutation(async () => {
      validateValue("Existing host name", hostName);
      validateHost(host);
      const config = await this.readConfig();
      const directives = parseDirectives(config);
      const blocks = findHostBlocks(config, directives);
      const block = mutableBlock(blocks, hostName);

      if (
        host.name !== hostName &&
        matchingBlocks(blocks, host.name).some((candidate) => candidate !== block)
      ) {
        throw new Error(`SSH host already exists: ${host.name}`);
      }

      const newline = newlineFor(config);
      const suffix = block.end < config.length ? newline : "";
      const replacement = `${serializeHost(host, newline)}${newline}${suffix}`;
      const updated =
        config.slice(0, block.start) + replacement + config.slice(block.end);
      await this.writeConfig(updated);
    });
  }

  async delete(hostName: string): Promise<void> {
    return this.enqueueMutation(async () => {
      validateValue("Host name", hostName);
      const config = await this.readConfig();
      const directives = parseDirectives(config);
      const block = mutableBlock(findHostBlocks(config, directives), hostName);
      const updated = config.slice(0, block.start) + config.slice(block.end);
      await this.writeConfig(updated);
    });
  }

  async parseConfig(): Promise<Host[]> {
    const config = await this.readConfig();
    return parseHosts(parseDirectives(config));
  }

  private async readConfig(): Promise<string> {
    try {
      return await readFile(this.configPath, "utf8");
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return "";
      }
      throw error;
    }
  }

  private async writeConfig(config: string): Promise<void> {
    const directory = dirname(this.configPath);
    await mkdir(directory, { recursive: true, mode: 0o700 });

    let mode = 0o600;
    try {
      mode = (await stat(this.configPath)).mode & 0o777;
    } catch (error) {
      if (
        !(error instanceof Error && "code" in error && error.code === "ENOENT")
      ) {
        throw error;
      }
    }

    const temporaryPath = join(
      directory,
      `.${basename(this.configPath)}.${process.pid}.${randomUUID()}.tmp`,
    );

    try {
      await writeFile(temporaryPath, config, { mode });
      await chmod(temporaryPath, mode);
      await rename(temporaryPath, this.configPath);
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => {});
      throw error;
    }
  }

  private enqueueMutation(operation: () => Promise<void>): Promise<void> {
    const pending = this.mutationQueue.then(operation, operation);
    this.mutationQueue = pending.catch(() => {});
    return pending;
  }
}
