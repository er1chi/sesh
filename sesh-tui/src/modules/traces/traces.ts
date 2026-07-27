import type { Host } from "@/types";

export interface Trace {}

export interface ITraces {
  // figure out which agent
  // ssh client ->
  validateTraceLocationsForHost(host: Host): Promise<string[]>;
  ingestAgentTraces(): Promise<Trace[]>;
}

export class Traces implements ITraces {}

const t = new Traces();
