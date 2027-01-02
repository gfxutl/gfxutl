/** Releases decoder-owned resources only after submitted GPU work has completed. */
export class GpuFrameRetirement<T extends { close(): void }> {
  private pending = new Set<Promise<void>>();
  constructor(private readonly capacity = 2) {}
  async waitForSlot() {
    while (this.pending.size >= this.capacity) await this.pending.values().next().value;
  }
  retire(frames: T[], completion: Promise<unknown>) {
    const release = completion
      .catch(() => undefined)
      .then(() => {
        for (const frame of frames) {
          try {
            frame.close();
          } catch {
            /* Device loss can invalidate frames. */
          }
        }
      });
    this.pending.add(release);
    void release.finally(() => this.pending.delete(release));
  }
  async drain() {
    await Promise.all(this.pending);
  }
}

/** Fence the current submission; never use a display callback as a GPU fence. */
export function submittedGpuWork(renderer: { backend: unknown }): Promise<void> {
  const backend = (renderer.backend ?? {}) as {
    device?: { queue: { onSubmittedWorkDone(): Promise<void> } };
  };
  return backend.device?.queue.onSubmittedWorkDone() ?? Promise.resolve();
}
