const DEFAULT_MAX_FORWARD_GAP_SECONDS = 1;
const TIMESTAMP_EPSILON = 1e-10;

export interface SequentialTimedSample<T> {
  timestamp: number;
  duration?: number;
  clone(): T;
  close(): void;
}

/** One owned current sample, two queued samples and at most one iterator read. */
export class SequentialSampleCursor<T extends SequentialTimedSample<T>> {
  private samples: AsyncIterator<T> | null = null;
  private current: T | null = null;
  private ready: T[] = [];
  private reading: Promise<void> | null = null;
  private ended = false;
  private failure: unknown;
  private generation = 0;
  private lastTimestamp = -Infinity;

  constructor(
    private readonly createSamples: (startTimestamp: number) => AsyncIterator<T>,
    private readonly maxForwardGapSeconds = DEFAULT_MAX_FORWARD_GAP_SECONDS,
  ) {}

  /** Starts bounded prefetch without changing the presented sample or awaiting IO. */
  prime(timestamp: number) {
    if (!this.samples) this.samples = this.createSamples(timestamp);
    this.prefetch();
  }

  async sampleAt(timestamp: number): Promise<T | null> {
    if (!Number.isFinite(timestamp)) throw new TypeError("timestamp must be finite");
    if (
      Number.isFinite(this.lastTimestamp) &&
      (timestamp < this.lastTimestamp || timestamp - this.lastTimestamp > this.maxForwardGapSeconds)
    )
      this.close();
    this.prime(timestamp);
    this.lastTimestamp = timestamp;
    const generation = this.generation;
    try {
      for (;;) {
        if (generation !== this.generation) return null;
        if (this.failure) throw this.failure;
        while (this.ready.length && this.ready[0].timestamp - timestamp <= TIMESTAMP_EPSILON) {
          this.current?.close();
          this.current = this.ready.shift()!;
        }
        this.prefetch();
        // A known sample interval (including VFR) needs no lookahead barrier.
        const current = this.current;
        if (
          current &&
          (Math.abs(timestamp - current.timestamp) <= TIMESTAMP_EPSILON ||
            (current.duration !== undefined &&
              current.duration > 0 &&
              timestamp < current.timestamp + current.duration - TIMESTAMP_EPSILON))
        )
          return current.clone();
        if (this.ready.length || this.ended) return current?.clone() ?? null;
        if (this.reading) await this.reading;
      }
    } catch (error) {
      if (generation === this.generation) this.close();
      throw error;
    }
  }

  close() {
    this.generation++;
    this.current?.close();
    for (const sample of this.ready) sample.close();
    this.current = null;
    this.ready = [];
    const completion = this.samples?.return?.();
    if (completion) void Promise.resolve(completion).catch(() => undefined);
    this.samples = null;
    this.reading = null;
    this.ended = false;
    this.failure = undefined;
    this.lastTimestamp = -Infinity;
  }

  private prefetch() {
    if (!this.samples || this.reading || this.ended || this.failure || this.ready.length >= 2) return;
    const iterator = this.samples;
    const generation = this.generation;
    this.reading = Promise.resolve()
      .then(() => iterator.next())
      .then((result) => {
        if (generation !== this.generation) {
          if (!result.done) result.value.close();
          return;
        }
        if (result.done) this.ended = true;
        else this.ready.push(result.value);
      })
      .catch((error) => {
        if (generation === this.generation) {
          this.failure = error;
          this.ended = true;
        }
      })
      .finally(() => {
        if (generation !== this.generation) return;
        this.reading = null;
        this.prefetch();
      });
  }
}
