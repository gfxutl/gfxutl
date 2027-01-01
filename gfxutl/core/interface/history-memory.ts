/** Estimate retained JS data once per shared object, including typed arrays. */
export function estimateRetainedBytes(values: readonly unknown[]): number {
  const seen = new WeakSet<object>();
  function size(value: unknown): number {
    if (typeof value === "string") return value.length * 2;
    if (!value || typeof value !== "object") return 8;
    if (seen.has(value)) return 0;
    seen.add(value);
    if (ArrayBuffer.isView(value)) return value.byteLength;
    if (value instanceof ArrayBuffer) return value.byteLength;
    // File handles and Blobs have browser-managed storage, not enumerable JS payloads.
    return 32 + Object.entries(value).reduce((bytes, [key, child]) => bytes + key.length * 2 + size(child), 0);
  }
  return values.reduce<number>((bytes, value) => bytes + size(value), 0);
}
