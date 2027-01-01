import type * as THREE from "three/webgpu";

// Three.js 0.186.1 uploads VideoFrameTexture as an ordinary 2D texture. Keep
// this adapter local to each WebGPU backend; WebGL keeps its native upload path.
type VideoTexture = THREE.Texture & { isVideoFrameTexture?: boolean };
type SampleGenerator = (
  texture: VideoTexture,
  property: string,
  coordinates: string,
  ...args: Array<string | string[] | null | undefined>
) => string;
type Builder = {
  uniforms: Record<string, Array<{ name: string; node: { value: VideoTexture } }>>;
  getUniforms(stage: string): string;
  generateTexture: SampleGenerator;
  generateTextureLevel: SampleGenerator;
  generateTextureBias: SampleGenerator;
  generateTextureGrad: SampleGenerator;
  generateTextureSize(texture: VideoTexture, property: string, level: string): string;
  needsToWorkingColorSpace(texture: VideoTexture): boolean;
};
type Binding = { isSampledTexture?: boolean; texture?: VideoTexture };
type Backend = {
  isWebGPUBackend?: boolean;
  get(texture: THREE.Texture): { externalTexture?: VideoFrame; initialized?: boolean; version?: number };
  createTexture(texture: VideoTexture, options?: object): void;
  createDefaultTexture(texture: VideoTexture): void;
  updateTexture(texture: VideoTexture, options?: object): void;
  createNodeBuilder(...args: unknown[]): Builder;
  bindingUtils: {
    _createLayoutEntries(group: { bindings: Binding[] }): Array<{ texture?: object; externalTexture?: object }>;
  };
  dispose(): Promise<void>;
};

const installed = new WeakSet<object>();
const isVideo = (texture?: VideoTexture) => texture?.isVideoFrameTexture === true;

/** Install after renderer.init(), before any shader compilation or rendering. */
export function enableExternalVideoTextures(renderer: { backend: unknown }) {
  const backend = renderer.backend as Backend;
  if (!backend?.isWebGPUBackend || installed.has(backend)) return;
  installed.add(backend);

  let placeholder: VideoFrame | undefined;
  const setSource = (texture: VideoTexture, usePlaceholder = false) => {
    const data = backend.get(texture);
    // Shader warm-up may visit a texture before the first decoded frame exists.
    if (usePlaceholder && !placeholder) {
      const canvas = new OffscreenCanvas(1, 1);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Cannot create the external video texture placeholder");
      context.fillRect(0, 0, 1, 1);
      placeholder = new VideoFrame(canvas, { timestamp: 0 });
    }
    data.externalTexture = usePlaceholder ? placeholder : (texture.image as VideoFrame);
    data.initialized = true;
    data.version = texture.version;
    // Common Textures only advances generation on allocation. An external
    // frame changes the bound resource without allocating a GPUTexture.
    const textures = (renderer as unknown as { _textures: { get(texture: THREE.Texture): { generation: number } } })
      ._textures;
    textures.get(texture).generation = texture.version;
  };
  const createTexture = backend.createTexture.bind(backend);
  backend.createTexture = (texture, options) => {
    if (isVideo(texture)) setSource(texture);
    else createTexture(texture, options);
  };
  const createDefaultTexture = backend.createDefaultTexture.bind(backend);
  backend.createDefaultTexture = (texture) => {
    if (isVideo(texture)) setSource(texture, true);
    else createDefaultTexture(texture);
  };
  const updateTexture = backend.updateTexture.bind(backend);
  backend.updateTexture = (texture, options) => {
    if (isVideo(texture)) setSource(texture);
    else updateTexture(texture, options);
  };

  // Three's existing bind-group code calls device.importExternalTexture({ source })
  // and disables bind-group caching whenever externalTexture is present. Supply
  // its matching layout so each frame binds the current, still-open VideoFrame.
  const bindingUtils = backend.bindingUtils;
  const createLayoutEntries = bindingUtils._createLayoutEntries.bind(bindingUtils);
  bindingUtils._createLayoutEntries = (group) => {
    const entries = createLayoutEntries(group);
    group.bindings.forEach((binding, index) => {
      if (binding.isSampledTexture && isVideo(binding.texture)) {
        delete entries[index].texture;
        entries[index].externalTexture = {};
      }
    });
    return entries;
  };

  const createNodeBuilder = backend.createNodeBuilder.bind(backend);
  backend.createNodeBuilder = (...args) => {
    const builder = createNodeBuilder(...args);
    const getUniforms = builder.getUniforms.bind(builder);
    builder.getUniforms = (stage) => {
      let code = getUniforms(stage);
      for (const uniform of builder.uniforms[stage]) {
        if (isVideo(uniform.node.value)) {
          code = code.replace(`var ${uniform.name} : texture_2d<f32>;`, `var ${uniform.name} : texture_external;`);
        }
      }
      return code;
    };
    for (const method of [
      "generateTexture",
      "generateTextureLevel",
      "generateTextureBias",
      "generateTextureGrad",
    ] as const) {
      const generate = builder[method].bind(builder);
      builder[method] = (texture, property, coordinates, ...sampleArgs) => {
        if (!isVideo(texture)) return generate(texture, property, coordinates, ...sampleArgs);
        const offset = sampleArgs[method === "generateTexture" ? 1 : 2];
        let uv = coordinates;
        if (offset) uv = `( ${uv} + vec2<f32>( ${offset} ) / vec2<f32>( textureDimensions( ${property} ) ) )`;
        // copyExternalImageToTexture used to perform this flip during upload.
        if (texture.flipY) uv = `vec2<f32>( ( ${uv} ).x, 1.0 - ( ${uv} ).y )`;
        return `textureSampleBaseClampToEdge( ${property}, ${property}_sampler, ${uv} )`;
      };
    }
    const generateTextureSize = builder.generateTextureSize.bind(builder);
    builder.generateTextureSize = (texture, property, level) =>
      isVideo(texture) ? `textureDimensions( ${property} )` : generateTextureSize(texture, property, level);
    const needsToWorkingColorSpace = builder.needsToWorkingColorSpace.bind(builder);
    // External sampling returns encoded sRGB, without the hardware decoding of
    // an rgba8unorm-srgb texture. Let TextureNode perform that conversion once.
    builder.needsToWorkingColorSpace = (texture) => isVideo(texture) || needsToWorkingColorSpace(texture);
    return builder;
  };

  const dispose = backend.dispose.bind(backend);
  backend.dispose = async () => {
    try {
      await dispose();
    } finally {
      placeholder?.close();
      placeholder = undefined;
    }
  };
}
