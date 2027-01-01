/** A byte-bounded LRU; callers retain ownership of values rejected as oversized. */
export class ByteLru<K, V> {
  private entries = new Map<K, { value: V; bytes: number }>();
  usedBytes = 0;
  constructor(
    readonly maxBytes: number,
    readonly maxEntries = Infinity,
    private evicted?: (value: V) => void,
  ) {}
  get size() {
    return this.entries.size;
  }
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  set(key: K, value: V, bytes: number) {
    this.delete(key);
    if (bytes > this.maxBytes || bytes < 0 || !Number.isFinite(bytes)) return;
    this.entries.set(key, { value, bytes });
    this.usedBytes += bytes;
    while (this.usedBytes > this.maxBytes || this.entries.size > this.maxEntries)
      this.delete(this.entries.keys().next().value!);
  }
  delete(key: K) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.usedBytes -= entry.bytes;
    this.evicted?.(entry.value);
  }
  clear() {
    for (const key of [...this.entries.keys()]) this.delete(key);
  }
}
