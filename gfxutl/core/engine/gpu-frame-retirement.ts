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
    gl?: WebGL2RenderingContext;
  };
  if (backend.device) return backend.device.queue.onSubmittedWorkDone();
  const gl = backend.gl;
  if (!gl || gl.isContextLost()) return Promise.resolve();
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return Promise.resolve();
  gl.flush();
  return new Promise((resolve) => {
    const poll = () => {
      const status = gl.clientWaitSync(fence, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED && !gl.isContextLost()) {
        setTimeout(poll, 1);
        return;
      }
      gl.deleteSync(fence);
      resolve();
    };
    poll();
  });
}
