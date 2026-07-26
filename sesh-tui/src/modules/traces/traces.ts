export interface Trace {}

export interface ITraces {
  getTraceLocations(): string[];
  ingestAgentTraces(): Trace[];
}

export class Traces implements ITraces {}

const t = new Traces();
t.getTraceLocations();
