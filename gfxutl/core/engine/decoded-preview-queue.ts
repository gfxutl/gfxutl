/** Bounded ownership for asynchronous decoded frames. Prefetch never changes the scene. */
export class DecodedPreviewQueue<T extends { close(): void }> {
  private ready = new Map<string, T>();
  private pending = new Map<string, Promise<void>>();
  private generation = 0;
  private readyBytes = 0;
  get usedBytes() {
    return this.readyBytes;
  }
  private tail: Promise<void> = Promise.resolve();
  constructor(
    private readonly capacity = 3,
    private readonly bytes: (frame: T) => number = () => 0,
    private readonly maxBytes = Infinity,
  ) {}
  prefetch(key: string, decode: () => Promise<T | null>) {
    if (this.ready.has(key) || this.pending.has(key) || this.ready.size + this.pending.size >= this.capacity) return;
    const generation = this.generation;
    const request = this.tail
      .catch(() => undefined)
      .then(async () => {
        if (generation !== this.generation) return;
        const frame = await decode();
        if (!frame) return;
        if (generation !== this.generation) frame.close();
        else {
          const size = this.bytes(frame);
          if (size > this.maxBytes) {
            frame.close();
            return;
          }
          while (this.readyBytes + size > this.maxBytes && this.ready.size) {
            const [id, old] = this.ready.entries().next().value!;
            this.ready.delete(id);
            this.readyBytes -= this.bytes(old);
            old.close();
          }
          this.ready.set(key, frame);
          this.readyBytes += size;
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (this.pending.get(key) === request) this.pending.delete(key);
      });
    this.pending.set(key, request);
    this.tail = request;
  }
  async take(key: string, decode: () => Promise<T | null>) {
    // Evict completed lookahead on seek, making room for the requested frame.
    if (!this.pending.has(key) && !this.ready.has(key))
      for (const [id, frame] of this.ready) {
        frame.close();
        this.readyBytes -= this.bytes(frame);
        this.ready.delete(id);
      }
    this.prefetch(key, decode);
    // A seek may arrive while all slots are pending. Do not create an unbounded queue.
    if (!this.pending.has(key) && !this.ready.has(key)) return null;
    await this.pending.get(key);
    const frame = this.ready.get(key) ?? null;
    this.ready.delete(key);
    if (frame) this.readyBytes -= this.bytes(frame);
    return frame;
  }
  clear() {
    this.generation++;
    for (const frame of this.ready.values()) frame.close();
    this.ready.clear();
    this.readyBytes = 0;
    this.pending.clear();
    // Preserve tail serialization until an old decoder operation has finished.
  }
}
