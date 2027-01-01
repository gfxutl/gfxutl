/** Explicit ownership for GPU nodes; Material.dispose() does not dispose TSL nodes. */
export class OwnedResources {
  private resources = new Set<{ dispose(): void }>();
  private disposed = false;
  private static alive = new Map<{ dispose(): void }, number>();
  static get live() {
    return OwnedResources.alive.size;
  }
  static get gpuBytes() {
    const seen = new Set<object>();
    let bytes = 0;
    const visit = (value: any) => {
      if (!value || typeof value !== "object" || seen.has(value)) return;
      seen.add(value);
      if (value.isRenderTarget) {
        for (const texture of value.textures ?? [value.texture]) {
          const bpp = texture.type === 1016 ? 8 : texture.type === 1015 ? 16 : 4;
          bytes += value.width * value.height * bpp * Math.max(1, value.samples ?? 1);
        }
        if (value.depthBuffer) bytes += value.width * value.height * 4 * Math.max(1, value.samples ?? 1);
      } else if (Array.isArray(value)) for (const entry of value) visit(entry);
      else for (const [key, entry] of Object.entries(value)) if (/renderTarget/i.test(key)) visit(entry);
    };
    for (const resource of OwnedResources.alive.keys()) visit(resource);
    return bytes;
  }

  own<T extends { dispose(): void }>(resource: T): T {
    if (this.disposed) throw new Error("Resource owner has been disposed");
    if (!this.resources.has(resource)) {
      this.resources.add(resource);
      OwnedResources.alive.set(resource, (OwnedResources.alive.get(resource) ?? 0) + 1);
    }
    return resource;
  }

  dispose = () => {
    if (this.disposed) return;
    this.disposed = true;
    const resources = [...this.resources].reverse();
    this.resources.clear();
    let failure: unknown;
    for (const resource of resources) {
      const references = (OwnedResources.alive.get(resource) ?? 1) - 1;
      if (references > 0) {
        OwnedResources.alive.set(resource, references);
        continue;
      }
      OwnedResources.alive.delete(resource);
      try {
        resource.dispose();
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure) console.error("GPU resource disposal failed", failure);
  };
}
