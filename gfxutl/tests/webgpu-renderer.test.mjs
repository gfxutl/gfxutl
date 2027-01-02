import assert from "node:assert/strict";
import { after, test } from "node:test";
import * as THREE from "three/webgpu";
import { createModuleLoader } from "./helpers/module-loader.mjs";

const loader = await createModuleLoader();
after(() => loader.close());
const { WebGpuRenderer } = await loader.import("/core/rendering/webgpu-renderer.ts");
const webGpuThree = await loader.import("/core/rendering/three-library.ts");
const { handleMessage } = await loader.import("/core/engine/worker-dispatch.ts");

test("module libraries expose the WebGPU-only renderer without alternative GPU APIs", () => {
  assert.equal(webGpuThree.WebGPURenderer, WebGpuRenderer);
  for (const name of ["WebGLBackend", "WebGLCapabilities", "GLSLNodeBuilder"]) assert.equal(name in webGpuThree, false);
  assert.equal(webGpuThree.Scene, THREE.Scene);
  assert.equal(webGpuThree.MeshPhysicalMaterial, THREE.MeshPhysicalMaterial);
});

test("GPU initialization failures propagate without requesting another canvas context", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
    else delete globalThis.navigator;
  });
  const denied = new Error("GPU device request denied");
  const cases = [
    { gpu: undefined },
    { gpu: { requestAdapter: async () => null } },
    {
      gpu: {
        requestAdapter: async () => ({
          features: new Set(),
          requestDevice: async () => {
            throw denied;
          },
        }),
      },
    },
  ];
  for (const navigator of cases) {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: navigator });
    const renderer = new WebGpuRenderer({
      canvas: {
        width: 16,
        height: 9,
        style: {},
        getContext() {
          assert.fail("initialization failure must not request an alternative canvas context");
        },
      },
    });
    const backend = renderer.backend;
    await assert.rejects(renderer.init(), (error) => {
      if (navigator === cases[2]) assert.equal(error, denied);
      return true;
    });
    assert.equal(renderer.backend, backend);
    assert.ok(backend instanceof THREE.WebGPUBackend);
  }
});

test("the shared renderer preserves standard material conversion for text previews", () => {
  const renderer = new WebGpuRenderer({ canvas: { width: 16, height: 9, style: {} } });
  for (const Material of [
    THREE.MeshBasicMaterial,
    THREE.MeshPhongMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshPhysicalMaterial,
  ]) {
    const material = new Material({ color: 0x123456, opacity: 0.7, transparent: true });
    const nodeMaterial = renderer.library.fromMaterial(material);
    assert.equal(nodeMaterial.isNodeMaterial, true);
    assert.equal(nodeMaterial.color.getHex(), 0x123456);
    assert.equal(nodeMaterial.opacity, 0.7);
    assert.equal(nodeMaterial.transparent, true);
    material.dispose();
    nodeMaterial.dispose();
  }
});

test("initialization and canvas replacement failures report an unavailable engine", async () => {
  for (const type of ["init", "attach-canvas"]) {
    const responses = [];
    const fail = async () => {
      throw new Error("GPU unavailable");
    };
    await handleMessage(
      { initialize: fail, replaceCanvas: fail, send: (message) => responses.push(message) },
      { type },
    );
    assert.equal(responses.length, 1);
    assert.equal(responses[0].type, "error");
    assert.equal(responses[0].engineUnavailable, true);
    assert.equal(responses[0].message, "GPU unavailable");
  }
});
