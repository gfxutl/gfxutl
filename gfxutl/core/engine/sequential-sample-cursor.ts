const DEFAULT_MAX_FORWARD_GAP_SECONDS = 1;
const TIMESTAMP_EPSILON = 1e-10;

export interface SequentialTimedSample<T> {
  timestamp: number;
  clone(): T;
  close(): void;
}

/**
 * Keeps a sequential decoder iterator and one frame of look-ahead alive during
 * playback. Returned samples are clones so the caller can release them without
 * invalidating the cursor's frame for repeated presentation.
 */
export class SequentialSampleCursor<T extends SequentialTimedSample<T>> {
  private samples: AsyncIterator<T> | null = null;
  private current: T | null = null;
  private lookahead: T | null = null;
  private lastTimestamp = -Infinity;

  constructor(
    private readonly createSamples: (startTimestamp: number) => AsyncIterator<T>,
    private readonly maxForwardGapSeconds = DEFAULT_MAX_FORWARD_GAP_SECONDS,
  ) {}

  async sampleAt(timestamp: number) {
    if (!Number.isFinite(timestamp)) throw new TypeError("timestamp must be finite");
    if (timestamp < this.lastTimestamp || timestamp - this.lastTimestamp > this.maxForwardGapSeconds) this.close();
    try {
      if (!this.samples) {
        this.samples = this.createSamples(timestamp);
        this.lookahead = await this.readNext();
      }
      this.lastTimestamp = timestamp;
      while (this.lookahead && this.lookahead.timestamp - timestamp <= TIMESTAMP_EPSILON) {
        this.current?.close();
        this.current = this.lookahead;
        // Transfer ownership before awaiting: if decoding rejects, close()
        // must not release the same sample as both current and lookahead.
        this.lookahead = null;
        this.lookahead = await this.readNext();
      }
      return this.current?.clone() ?? null;
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close() {
    this.current?.close();
    this.lookahead?.close();
    this.current = null;
    this.lookahead = null;
    const completion = this.samples?.return?.();
    if (completion) void Promise.resolve(completion).catch(() => undefined);
    this.samples = null;
    this.lastTimestamp = -Infinity;
  }

  private async readNext() {
    const result = await this.samples!.next();
    return result.done ? null : result.value;
  }
}
