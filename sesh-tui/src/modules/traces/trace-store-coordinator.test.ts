import { describe, expect, test } from "bun:test";
import { TraceStoreCoordinator } from "./trace-store-coordinator";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function tick(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("TraceStoreCoordinator", () => {
  test("allows host mutations to run concurrently", async () => {
    const coordinator = new TraceStoreCoordinator();
    const release = deferred();
    const started: string[] = [];

    const first = coordinator.mutate(async () => {
      started.push("first");
      await release.promise;
    });
    const second = coordinator.mutate(async () => {
      started.push("second");
      await release.promise;
    });

    await tick();
    expect(started).toEqual(["first", "second"]);
    release.resolve();
    await Promise.all([first, second]);
  });

  test("takes an exclusive corpus snapshot between mutation generations", async () => {
    const coordinator = new TraceStoreCoordinator();
    const releaseMutation = deferred();
    const releaseSnapshot = deferred();
    const order: string[] = [];

    const firstMutation = coordinator.mutate(async () => {
      order.push("mutation:start");
      await releaseMutation.promise;
      order.push("mutation:end");
    });
    const snapshot = coordinator.snapshot(async () => {
      order.push("snapshot:start");
      await releaseSnapshot.promise;
      order.push("snapshot:end");
    });
    const laterMutation = coordinator.mutate(async () => {
      order.push("later-mutation");
    });

    await tick();
    expect(order).toEqual(["mutation:start"]);

    releaseMutation.resolve();
    await firstMutation;
    await tick();
    expect(order).toEqual(["mutation:start", "mutation:end", "snapshot:start"]);

    releaseSnapshot.resolve();
    await Promise.all([snapshot, laterMutation]);
    expect(order).toEqual([
      "mutation:start",
      "mutation:end",
      "snapshot:start",
      "snapshot:end",
      "later-mutation",
    ]);
  });
});
