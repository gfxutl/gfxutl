export interface ResourceMemory {
  cpuBytes: number;
  gpuBytes: number;
}
export const MEDIA_READ_CACHE_BYTES = 2 * 1024 * 1024;

/** Conservative working-set estimates, not a measurement of browser/driver allocation. */
export function estimateMediaResource(value: unknown, sourceSize: number, seen = new Set<object>()): ResourceMemory {
  let cpuBytes = 0,
    gpuBytes = 0;
  const once = (object: object | undefined, add: () => void) => {
    if (!object || seen.has(object)) return;
    seen.add(object);
    add();
  };
  const texture = (t: any) =>
    once(t, () => {
      const image = t.image;
      if (!image) return;
      const pixels =
        Math.max(1, image.width ?? image.displayWidth ?? 1) * Math.max(1, image.height ?? image.displayHeight ?? 1);
      gpuBytes += image.data?.byteLength ?? pixels * 4;
      if (t.generateMipmaps) gpuBytes += Math.ceil((pixels * 4) / 3);
      once(image.data, () => {
        cpuBytes += image.data.byteLength;
      });
    });
  const object = (root: any) =>
    root?.traverse?.((child: any) => {
      once(child.geometry, () => {
        const geometry = child.geometry;
        for (const attribute of [...Object.values(geometry.attributes ?? {}), geometry.index]) {
          const array = (attribute as any)?.array ?? (attribute as any)?.data?.array;
          once(array, () => {
            cpuBytes += array.byteLength;
            gpuBytes += array.byteLength;
          });
        }
      });
      for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
        if (material) for (const entry of Object.values(material)) if ((entry as any)?.isTexture) texture(entry);
      }
    });
  const runtime = value as any;
  if (!runtime) return { cpuBytes, gpuBytes };
  if (runtime.input) {
    cpuBytes += Math.min(sourceSize, MEDIA_READ_CACHE_BYTES) * (runtime.initInput ? 2 : 1);
    // Reserve codec working surfaces; actual hardware decoder allocation is opaque.
    if (runtime.videoSink) cpuBytes += (runtime.width ?? 0) * (runtime.height ?? 0) * 6;
    if (runtime.audioSink) cpuBytes += 512 * 1024;
  }
  once(runtime.bitmap, () => {
    cpuBytes += runtime.bitmap.width * runtime.bitmap.height * 4;
  });
  if (runtime.sourceTexture) texture(runtime.sourceTexture);
  if (runtime.textures) for (const t of runtime.textures.values()) texture(t);
  if (runtime.mesh) object(runtime.mesh);
  if (runtime.scene) object(runtime.scene);
  if (runtime.model) object(runtime.model);
  if (runtime.frame) {
    const pixels = runtime.frame.displayWidth * runtime.frame.displayHeight;
    cpuBytes += pixels * 4;
    gpuBytes += pixels * 4;
  }
  if (ArrayBuffer.isView(value)) cpuBytes += value.byteLength;
  return { cpuBytes, gpuBytes };
}
