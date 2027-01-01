/** One immutable, full-size presentation retained across pause/resume. */
export class PresentedPreviewFrame<
  T extends { displayWidth: number; displayHeight: number; clone(): T; close(): void },
> {
  private entry?: { key: string; timestamp: number; frame: T };

  constructor(private readonly maxBytes = 32 * 1024 * 1024) {}

  get usedBytes() {
    const frame = this.entry?.frame;
    return frame ? frame.displayWidth * frame.displayHeight * 4 : 0;
  }

  replace(key: string, time: number, frame: T) {
    this.clear();
    if (frame.displayWidth * frame.displayHeight * 4 > this.maxBytes) {
      frame.close();
      return;
    }
    this.entry = { key, timestamp: Math.round(time * 1_000_000), frame };
  }

  /** Borrow only while encoding synchronously; ownership stays with this holder. */
  get(key: string, time: number) {
    return this.entry?.key === key && this.entry.timestamp === Math.round(time * 1_000_000)
      ? this.entry.frame
      : undefined;
  }

  /** The caller retires this clone after its own GPU submission completes. */
  clone(key: string, time: number) {
    const frame = this.get(key, time);
    if (frame) return frame.clone();
    this.clear();
    return undefined;
  }

  clear() {
    this.entry?.frame.close();
    this.entry = undefined;
  }
}
