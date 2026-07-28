import type { Host } from "@/types";
import { hostname, homedir } from "node:os";
import { join } from "node:path";

interface ParsedHost {
  alias: string;
  hostname?: string;
  user?: string;
  port?: string;
  identityFiles: string[];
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
      quote = quote === character ? undefined : quote ?? character;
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

export function parseSshHosts(config: string): Host[] {
  const parsedHosts: ParsedHost[] = [];
  const hostsByAlias = new Map<string, ParsedHost>();
  let currentHosts: ParsedHost[] = [];

  for (const rawLine of config.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;

    const directive = line.match(/^([^\s=]+)\s*(?:=\s*)?(.*)$/);
    if (!directive) continue;

    const key = directive[1]?.toLowerCase();
    const values = tokenize(directive[2] ?? "");

    if (key === "host") {
      currentHosts = values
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

    if (key === "match") {
      currentHosts = [];
      continue;
    }

    // Include directives are intentionally ignored. This panel reflects only
    // hosts explicitly declared in ~/.ssh/config.
    if (key === "include") continue;

    const value = values[0];
    if (!value) continue;

    for (const host of currentHosts) {
      if (key === "hostname" && host.hostname === undefined) {
        host.hostname = value;
      } else if (key === "user" && host.user === undefined) {
        host.user = value;
      } else if (key === "port" && host.port === undefined) {
        host.port = value;
      } else if (key === "identityfile") {
        host.identityFiles.push(value);
      }
    }
  }

  return parsedHosts.map((host) => {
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
  });
}

async function localMachineName(): Promise<string> {
  if (process.platform === "darwin") {
    try {
      const command = Bun.spawn(["scutil", "--get", "ComputerName"], {
        stdout: "pipe",
        stderr: "ignore",
      });
      const name = (await new Response(command.stdout).text()).trim();
      if ((await command.exited) === 0 && name) return name;
    } catch {
      // Fall through to the portable hostname lookup.
    }
  }

  return hostname().trim() || "local";
}

export async function discoverHosts(
  configPath = join(homedir(), ".ssh", "config"),
): Promise<Host[]> {
  const localName = await localMachineName();
  const localHost: Host = {
    kind: "local",
    name: localName,
    detail: `local · ${hostname() || "this machine"}`,
    count: "—",
  };

  try {
    const config = await Bun.file(configPath).text();
    return [localHost, ...parseSshHosts(config)];
  } catch {
    return [localHost];
  }
}
