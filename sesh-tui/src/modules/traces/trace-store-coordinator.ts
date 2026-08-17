type TraceStoreOperation = "mutation" | "snapshot";

interface Waiter {
  operation: TraceStoreOperation;
  resolve: () => void;
}

/**
 * Coordinates access to the mirrored trace store.
 *
 * Host synchronizations mutate disjoint host directories and may run together.
 * Corpus snapshots are exclusive: they wait for active synchronizations and
 * prevent new synchronizations from starting until the snapshot is complete.
 */
export class TraceStoreCoordinator {
  private activeMutations = 0;
  private snapshotActive = false;
  private readonly waiters: Waiter[] = [];

  mutate<T>(operation: () => Promise<T>): Promise<T> {
    return this.run("mutation", operation);
  }

  snapshot<T>(operation: () => Promise<T>): Promise<T> {
    return this.run("snapshot", operation);
  }

  private async run<T>(
    kind: TraceStoreOperation,
    operation: () => Promise<T>,
  ): Promise<T> {
    await this.acquire(kind);
    try {
      return await operation();
    } finally {
      this.release(kind);
    }
  }

  private acquire(operation: TraceStoreOperation): Promise<void> {
    return new Promise((resolve) => {
      this.waiters.push({ operation, resolve });
      this.drain();
    });
  }

  private release(operation: TraceStoreOperation): void {
    if (operation === "mutation") this.activeMutations--;
    else this.snapshotActive = false;
    this.drain();
  }

  private drain(): void {
    if (this.snapshotActive) return;

    if (
      this.activeMutations === 0 &&
      this.waiters[0]?.operation === "snapshot"
    ) {
      this.snapshotActive = true;
      this.waiters.shift()?.resolve();
      return;
    }

    if (this.waiters[0]?.operation === "snapshot") return;

    while (this.waiters[0]?.operation === "mutation") {
      this.activeMutations++;
      this.waiters.shift()?.resolve();
    }
  }
}

export const traceStoreCoordinator = new TraceStoreCoordinator();
