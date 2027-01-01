/** Bounds the transferred output queue to one 1 MiB chunk per output stream. */
export class ExportWriteBridge {
  private sequence = 0;
  private pending = new Map<
    number,
    { resolve(): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }
  >();
  constructor(
    private send: (sequence: number, target: "media" | "init", data: Uint8Array<ArrayBuffer>, position: number) => void,
  ) {}

  async write(target: "media" | "init", data: Uint8Array, position: number) {
    for (let offset = 0; offset < data.byteLength; offset += 1024 * 1024) {
      const chunk = new Uint8Array(data.subarray(offset, offset + 1024 * 1024));
      const sequence = ++this.sequence;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(sequence);
          reject(new Error("出力先への書き込みがタイムアウトしました"));
        }, 30_000);
        this.pending.set(sequence, { resolve, reject, timer });
        try {
          this.send(sequence, target, chunk, position + offset);
        } catch (error) {
          this.ack(sequence, String(error));
        }
      });
    }
  }

  ack(sequence: number, error?: string) {
    const pending = this.pending.get(sequence);
    if (!pending) return;
    this.pending.delete(sequence);
    clearTimeout(pending.timer);
    if (error) pending.reject(new Error(error));
    else pending.resolve();
  }

  abort(error = new DOMException("Export canceled", "AbortError")) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
