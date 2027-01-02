import { Renderer, StandardNodeLibrary, WebGPUBackend, type RendererParameters } from "three/webgpu";

/** Uses Three's standard materials with a WebGPU backend and no fallback. */
export class WebGpuRenderer extends Renderer {
  readonly isWebGPURenderer = true;
  library = new StandardNodeLibrary();

  constructor(
    options: Omit<RendererParameters, "getFallback"> & NonNullable<ConstructorParameters<typeof WebGPUBackend>[0]> = {},
  ) {
    super(new WebGPUBackend(options), { ...options, getFallback: null });
  }
}
