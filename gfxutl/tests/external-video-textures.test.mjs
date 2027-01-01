import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { texture as textureNode, textureSize, uv, vec4 } from "three/tsl";
import Textures from "three/src/renderers/common/Textures.js";
import Bindings from "three/src/renderers/common/Bindings.js";
import BindGroup from "three/src/renderers/common/BindGroup.js";
import { NodeSampledTexture } from "three/src/renderers/common/nodes/NodeSampledTexture.js";

const source = await readFile(new URL("../core/engine/external-video-textures.ts", import.meta.url), "utf8");
const { enableExternalVideoTextures } = await import(
  `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source)).toString("base64")}`
);

function setup() {
  const renderer = new THREE.WebGPURenderer({ canvas: { width: 16, height: 9, style: {} } });
  // Exercise Three's real texture/binding managers and WGSL generator. Only the
  // GPU device is a stub; no browser, GPU, canvas context or codec is started.
  renderer.hasFeature = () => false;
  const backend = renderer.backend;
  backend.renderer = renderer;
  const imports = [];
  backend.device = {
    destroy() {},
    features: new Set(),
    limits: {},
    createTexture() {
      assert.fail("VideoFrame must not allocate an intermediate GPUTexture");
    },
    queue: {
      copyExternalImageToTexture() {
        assert.fail("VideoFrame must not be copied");
      },
    },
    importExternalTexture({ source }) {
      assert.equal(source.closed, false);
      const resource = { source };
      imports.push(resource);
      return resource;
    },
    createBindGroupLayout: (descriptor) => structuredClone(descriptor),
    createBindGroup: (descriptor) => ({ ...descriptor, entries: [...descriptor.entries] }),
  };
  renderer._textures = new Textures(renderer, backend, renderer.info);
  const bindings = new Bindings(backend, { updateGroup: () => true }, renderer._textures, {}, {}, renderer.info);
  enableExternalVideoTextures(renderer);
  return { renderer, backend, bindings, imports };
}

function frame(timestamp) {
  return {
    timestamp,
    width: 16,
    height: 9,
    closed: false,
    close() {
      this.closed = true;
    },
  };
}

test("Three imports the current VideoFrame and replaces its binding on each frame change", () => {
  const { backend, bindings, imports } = setup();
  const texture = new THREE.VideoFrameTexture();
  texture.colorSpace = THREE.SRGBColorSpace;
  const first = frame(0);
  texture.setFrame(first);
  const binding = new NodeSampledTexture("video", textureNode(texture));
  binding.setVisibility(2);
  const group = new BindGroup("video", [binding]);
  const object = { getBindings: () => [group] };
  bindings.updateForRender(object);
  assert.ok(imports.length > 0);
  assert.ok(imports.every((resource) => resource.source === first));
  assert.deepEqual(backend.get(group).layout.layoutGPU.entries, [{ binding: 0, visibility: 2, externalTexture: {} }]);
  const oldGroup = backend.get(group).group;
  const importCount = imports.length;
  bindings.updateForRender(object);
  assert.equal(imports.length, importCount, "an open, unchanged VideoFrame can reuse its imported texture");

  const second = frame(33333);
  texture.setFrame(second);
  bindings.updateForRender(object);
  assert.equal(imports.length, importCount + 1);
  assert.equal(imports.at(-1).source, second);
  assert.notEqual(backend.get(group).group, oldGroup);
  assert.equal(backend.get(texture).texture, undefined);
  assert.equal(first.closed, false, "frame retirement remains owned by the worker's GPU fence");
  texture.dispose();
  assert.equal(second.closed, false);
});

test("warm-up uses an external placeholder, then imports the first real frame", async () => {
  const previousFrame = globalThis.VideoFrame;
  const previousCanvas = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = class {
    getContext() {
      return { fillRect() {} };
    }
  };
  globalThis.VideoFrame = class {
    closed = false;
    close() {
      this.closed = true;
    }
  };
  try {
    const { renderer, backend } = setup();
    const texture = new THREE.VideoFrameTexture();
    texture.colorSpace = THREE.SRGBColorSpace;
    renderer._textures.updateTexture(texture);
    const placeholder = backend.get(texture).externalTexture;
    assert.ok(placeholder instanceof globalThis.VideoFrame);
    const decoded = frame(0);
    texture.setFrame(decoded);
    renderer._textures.updateTexture(texture);
    assert.equal(backend.get(texture).externalTexture, decoded);
    texture.dispose();
    await backend.dispose();
    assert.equal(placeholder.closed, true);
    assert.equal(decoded.closed, false);
  } finally {
    if (previousFrame === undefined) delete globalThis.VideoFrame;
    else globalThis.VideoFrame = previousFrame;
    if (previousCanvas === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = previousCanvas;
  }
});

function shader(renderer, material) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), material);
  const builder = renderer.backend.createNodeBuilder(mesh, renderer);
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.PerspectiveCamera();
  builder.build();
  mesh.geometry.dispose();
  material.dispose();
  return builder.fragmentShader;
}

test("real Three shaders use external sampling, UV transforms, Y flip and sRGB decoding", () => {
  const { renderer } = setup();
  const texture = new THREE.VideoFrameTexture();
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.offset.set(0.25, 0.1);
  texture.repeat.set(0.5, 0.8);
  for (const Material of [THREE.MeshBasicNodeMaterial, THREE.MeshBasicMaterial]) {
    const direct = shader(renderer, new Material({ map: texture }));
    assert.match(direct, /: texture_external;/);
    assert.match(direct, /textureSampleBaseClampToEdge\(/);
    assert.match(direct, /1\.0 -/);
    assert.match(direct, /mat3x3<f32>/, "crop transform remains part of the sampled coordinates");
    assert.match(direct, /sRGBTransferEOTF/);
    assert.doesNotMatch(direct, /textureSample\(|texture_2d<f32>/);
  }

  const size = textureSize(textureNode(texture));
  const sample = textureNode(texture, uv().add(size.reciprocal()));
  sample.setUpdateMatrix(true);
  const effects = shader(renderer, new THREE.MeshBasicNodeMaterial({ colorNode: vec4(sample.rgb.mul(0.5), sample.a) }));
  assert.match(effects, /textureDimensions\( \w+ \)/, "effects query external dimensions without a mip level");
  assert.match(effects, /textureSampleBaseClampToEdge\(/);
  assert.match(effects, /sRGBTransferEOTF/);
  assert.doesNotMatch(effects, /textureDimensions\( \w+,/);
  texture.flipY = false;
  const unflipped = shader(renderer, new THREE.MeshBasicNodeMaterial({ map: texture }));
  assert.doesNotMatch(unflipped, /1\.0 -/);
  texture.dispose();
});

test("ordinary textures keep their shader and backend upload paths; installation is idempotent", () => {
  const { renderer, backend } = setup();
  const createTexture = backend.createTexture;
  const createNodeBuilder = backend.createNodeBuilder;
  enableExternalVideoTextures(renderer);
  assert.equal(backend.createTexture, createTexture);
  assert.equal(backend.createNodeBuilder, createNodeBuilder);
  const texture = new THREE.Texture();
  const code = shader(renderer, new THREE.MeshBasicNodeMaterial({ map: texture }));
  assert.match(code, /: texture_2d<f32>;/);
  assert.match(code, /textureSample\(/);
  assert.doesNotMatch(code, /texture_external|textureSampleBaseClampToEdge|sRGBTransferEOTF/);
  const calls = [];
  backend.textureUtils.createTexture = (...args) => calls.push(args);
  backend.createTexture(texture, { width: 16, height: 9 });
  assert.equal(calls[0][0], texture);
  const webgl = { isWebGPUBackend: false };
  enableExternalVideoTextures({ backend: webgl });
  assert.deepEqual(webgl, { isWebGPUBackend: false });
  texture.dispose();
});
