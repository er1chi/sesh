import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { ClaudeTraceAdapter } from "./adapters/claude";
import { CodexTraceAdapter } from "./adapters/codex";
import { CursorTraceAdapter } from "./adapters/cursor";
import { OpenCodeTraceAdapter } from "./adapters/opencode";
import { PiTraceAdapter } from "./adapters/pi";
import type { TraceAdapter } from "./adapters/trace-adapter";
import { NormalizedSessionFinalizer } from "./normalized-session";
import type {
  I_Ingest,
  IngestAgent,
  IngestError,
  IngestOptions,
  IngestResult,
  NormalizedSession,
} from "./types";

export type {
  I_Ingest,
  IngestAgent,
  IngestError,
  IngestOptions,
  IngestResult,
  NormalizedAttachment,
  NormalizedEvent,
  NormalizedEventKind,
  NormalizedOutcomeStatus,
  NormalizedSession,
  NormalizedUsage,
} from "./types";

export class Ingest implements I_Ingest {
  private readonly root: string;
  private readonly outputPath: string;
  private readonly adapters: Map<IngestAgent, TraceAdapter>;
  private readonly finalizer = new NormalizedSessionFinalizer();

  constructor(options: IngestOptions = {}) {
    this.root = options.root ?? join(homedir(), ".sesh");
    this.outputPath = options.outputPath ?? join(this.root, "sessions.jsonl");
    const adapters: TraceAdapter[] = [
      new PiTraceAdapter(),
      new ClaudeTraceAdapter(),
      new CodexTraceAdapter(),
      new CursorTraceAdapter(),
      new OpenCodeTraceAdapter(),
    ];
    this.adapters = new Map(
      adapters.map((adapter) => [adapter.agent, adapter]),
    );
  }

  async ingest(outputPath = this.outputPath): Promise<IngestResult> {
    const paths = await this.tracePaths(this.root);
    const temporaryPath = `${outputPath}.${process.pid}.${Date.now()}.tmp`;
    const errors: IngestError[] = [];
    let written = 0;
    let skipped = 0;

    await mkdir(dirname(outputPath), { recursive: true });
    const sink = Bun.file(temporaryPath).writer();
    let sinkOpen = true;

    try {
      for (const path of paths) {
        const adapter = this.adapterForPath(path);
        if (!adapter) continue;

        try {
          const content = await Bun.file(path).text();
          const session = this.normalizeWith(adapter, content, path);
          sink.write(`${JSON.stringify(session)}\n`);
          written++;
        } catch (cause) {
          skipped++;
          errors.push({
            path,
            message: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }

      await sink.end();
      sinkOpen = false;
      await rename(temporaryPath, outputPath);
    } catch (cause) {
      if (sinkOpen) await Promise.resolve(sink.end()).catch(() => {});
      await rm(temporaryPath, { force: true });
      throw cause;
    }

    return { outputPath, written, skipped, errors };
  }

  normalizePi(content: string, sourcePath = ""): NormalizedSession {
    return this.normalizeAgent("pi", content, sourcePath);
  }

  normalizeClaude(content: string, sourcePath = ""): NormalizedSession {
    return this.normalizeAgent("claude", content, sourcePath);
  }

  normalizeCodex(content: string, sourcePath = ""): NormalizedSession {
    return this.normalizeAgent("codex", content, sourcePath);
  }

  normalizeCursor(content: string, sourcePath = ""): NormalizedSession {
    return this.normalizeAgent("cursor", content, sourcePath);
  }

  normalizeOpenCode(content: string, sourcePath = ""): NormalizedSession {
    return this.normalizeAgent("opencode", content, sourcePath);
  }

  private normalizeAgent(
    agent: IngestAgent,
    content: string,
    sourcePath: string,
  ): NormalizedSession {
    const adapter = this.adapters.get(agent);
    if (!adapter) throw new Error(`No trace adapter registered for ${agent}`);
    return this.normalizeWith(adapter, content, sourcePath);
  }

  private normalizeWith(
    adapter: TraceAdapter,
    content: string,
    sourcePath: string,
  ): NormalizedSession {
    return this.finalizer.finalize(
      adapter.agent,
      content,
      sourcePath,
      adapter.normalize(content, sourcePath),
    );
  }

  private adapterForPath(path: string): TraceAdapter | undefined {
    for (const adapter of this.adapters.values()) {
      if (adapter.matchesPath(path)) return adapter;
    }
    return undefined;
  }

  private async tracePaths(root: string): Promise<string[]> {
    const paths: string[] = [];
    const visit = async (directory: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch (cause) {
        if (directory === root) throw cause;
        return;
      }

      await Promise.all(
        entries.map(async (entry) => {
          const path = join(directory, entry.name);
          if (entry.isDirectory()) await visit(path);
          else if (
            entry.isFile() &&
            (entry.name.endsWith(".jsonl") || entry.name.endsWith(".json"))
          ) {
            paths.push(path);
          }
        }),
      );
    };

    await visit(root);
    return paths.sort();
  }
}
