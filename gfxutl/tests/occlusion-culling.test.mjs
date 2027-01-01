import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import * as THREE from "three/webgpu";
import CanvasTarget from "three/src/renderers/common/CanvasTarget.js";
import { createServer } from "vite";

let server, cacheDir, OcclusionCuller, renderWithOcclusion, ThreeRendererCore, nativePreviewViewport;
before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "gfxutl-occlusion-test-"));
  server = await createServer({
    configFile: false,
    cacheDir,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
  });
  ({ OcclusionCuller, renderWithOcclusion } = await server.ssrLoadModule("/core/engine/occlusion-culling.ts"));
  ({ ThreeRendererCore } = await server.ssrLoadModule("/core/engine/three-renderer-core.ts"));
  ({ nativePreviewViewport } = await server.ssrLoadModule("/core/protocol/preview-resolution.ts"));
});
after(async () => {
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

test("inspector renders at the measured physical viewport resolution across fractional DPI and resizes", () => {
  const target = new CanvasTarget({ width: 1, height: 1 });
  const drawn = [];
  const renderer = {
    setPixelRatio: (value) => target.setPixelRatio(value),
    setSize: (width, height, style) => target.setSize(width, height, style),
    render: () => drawn.push(target.getDrawingBufferSize(new THREE.Vector2()).toArray()),
  };
  const settings = {
    camera: {
      id: "camera-1",
      projection: "perspective",
      position: [0, 0, 10],
      target: [0, 0, 0],
      fov: 60,
      near: 0.1,
      far: 100,
      zoom: 1,
    },
    renderer: { previewScale: 0.25, postProcessing: false },
  };
  const core = new ThreeRendererCore(renderer, new THREE.Scene(), settings, {});
  for (const [dpr, pixels] of [
    [1.25, [1001, 564]],
    [2, [1603, 901]],
    [1.1, [881, 496]],
  ]) {
    const viewport = nativePreviewViewport(801.2, 450.6, dpr, { width: pixels[0], height: pixels[1] });
    core.resize(viewport.width, viewport.height, viewport.dpr);
    core.applyCameraSettings(settings);
    core.render("inspector");
    assert.deepEqual(drawn.at(-1), pixels);
    assert.equal(target.getPixelRatio(), dpr);
    assert.equal(core.previewCamera, core.inspectorCamera);
  }
  core.inspectorGrid.geometry.dispose();
  core.inspectorGrid.material.dispose();
  core.inspectorAxes.geometry.dispose();
  core.inspectorAxes.material.dispose();
  core.cameraHelper.dispose();
});

function fixture(orthographic = false) {
  const scene = new THREE.Scene();
  const camera = orthographic
    ? new THREE.OrthographicCamera(-8, 8, 4.5, -4.5, 0.1, 100)
    : new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 0.5), new THREE.MeshBasicNodeMaterial());
  wall.position.z = 2;
  wall.name = "wall";
  const hidden = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicNodeMaterial());
  hidden.name = "hidden";
  scene.add(wall, hidden);
  return { scene, camera, wall, hidden, culler: new OcclusionCuller() };
}

test("occlusion is conservative and updates immediately for each camera and scene pose", () => {
  for (const orthographic of [false, true]) {
    const { scene, camera, wall, hidden, culler } = fixture(orthographic);
    assert.deepEqual([...culler.collect(scene, camera)], [hidden]);
    assert.equal(hidden.visible, true);
    camera.position.set(12, 0, 0);
    camera.lookAt(0, 0, 0);
    assert.equal(culler.collect(scene, camera).has(hidden), false);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    assert.equal(culler.collect(scene, camera).has(hidden), true);
    wall.visible = false;
    assert.equal(culler.collect(scene, camera).has(hidden), false);
    wall.visible = true;
    hidden.position.x = orthographic ? 3.8 : 5;
    assert.equal(culler.collect(scene, camera).has(hidden), false, "partly visible bounds must survive");
    hidden.position.x = 0;
    const parent = new THREE.Group();
    scene.add(parent);
    parent.add(wall);
    parent.position.x = 10;
    assert.equal(culler.collect(scene, camera).has(hidden), false);
    parent.position.x = 0;
    assert.equal(culler.collect(scene, camera).has(hidden), true);
    parent.visible = false;
    assert.equal(culler.collect(scene, camera).has(hidden), false);
  }
});

test("alpha holes, transmission, clipping, overlays and displaced meshes never become unsafe occluders", () => {
  const mutations = [
    (m) => {
      m.transparent = true;
      m.opacity = 0.5;
    },
    (m) => {
      m.alphaTest = 0.5;
    },
    (m) => {
      m.map = new THREE.Texture();
    },
    (m) => {
      m.wireframe = true;
    },
    (m) => {
      m.depthWrite = false;
    },
    (m) => {
      m.depthTest = false;
    },
    (m) => {
      m.polygonOffset = true;
    },
    (m) => {
      m.blending = THREE.AdditiveBlending;
    },
    (m) => {
      m.colorNode = {};
    },
    (m) => {
      m.opacityNode = {};
    },
    (m) => {
      m.positionNode = {};
    },
    (m) => {
      m.transmissionNode = {};
    },
    (m) => {
      m.clippingPlanes = [new THREE.Plane()];
    },
  ];
  for (const mutate of mutations) {
    const { scene, camera, wall, hidden, culler } = fixture();
    mutate(wall.material);
    assert.equal(culler.collect(scene, camera).has(hidden), false, mutate.toString());
  }
  const { scene, camera, wall, hidden, culler } = fixture();
  hidden.material.depthTest = false;
  assert.equal(culler.collect(scene, camera).has(hidden), false);
  hidden.material.depthTest = true;
  wall.layers.set(31);
  camera.layers.enableAll();
  assert.equal(culler.collect(scene, camera).has(hidden), false, "editor helpers do not hide content");
  wall.layers.set(0);
  hidden.position.z = 9.9;
  assert.equal(culler.collect(scene, camera).has(hidden), false, "near-plane intersections remain visible");
  hidden.position.z = 0;
  const clipped = new THREE.ClippingGroup();
  scene.add(clipped);
  clipped.add(wall);
  assert.equal(culler.collect(scene, camera).has(hidden), false);
});

test("actual scene materials occlude while bounds refresh for changed and replaced geometry attributes", async () => {
  const { ThreeSceneCore } = await server.ssrLoadModule("/core/engine/three-scene-core.ts");
  const { scene, camera, wall, hidden, culler } = fixture();
  const core = new ThreeSceneCore(scene);
  scene.remove(wall);
  try {
    const object = await core.upsert({
      id: "occluder",
      geometry: { id: "box", kind: "box" },
      material: { kind: "standard" },
      transform: { position: [0, 0, 2], scale: [8, 8, 0.5] },
    });
    assert.equal(culler.collect(scene, camera).has(hidden), true);
    object.material.userData.gfxOpacityNode.value = 0.5;
    assert.equal(culler.collect(scene, camera).has(hidden), false);
    object.material.userData.gfxOpacityNode.value = 1;
    const position = hidden.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) + 20);
    position.needsUpdate = true;
    assert.equal(culler.collect(scene, camera).has(hidden), false);
    hidden.geometry.setAttribute("position", new THREE.BoxGeometry().getAttribute("position"));
    assert.equal(culler.collect(scene, camera).has(hidden), true);
  } finally {
    core.dispose();
  }
});

test("plane sides, reflected transforms, triangle geometry and draw ranges preserve visible surfaces", () => {
  const { scene, camera, wall, hidden, culler } = fixture();
  wall.geometry = new THREE.PlaneGeometry(8, 8);
  assert.equal(culler.collect(scene, camera).has(hidden), true);
  wall.rotation.y = Math.PI;
  assert.equal(culler.collect(scene, camera).has(hidden), false, "back-facing planes cannot occlude");
  wall.material.side = THREE.DoubleSide;
  assert.equal(culler.collect(scene, camera).has(hidden), true);
  wall.rotation.y = 0;
  wall.material.side = THREE.FrontSide;
  wall.scale.x = -1;
  assert.equal(
    culler.collect(scene, camera).has(hidden),
    true,
    "mirror transforms match the renderer's front-face convention",
  );
  wall.scale.x = 1;
  hidden.position.set(-1.5, 1.5, 0);
  wall.geometry = wall.geometry.toNonIndexed();
  assert.equal(culler.collect(scene, camera).has(hidden), true, "general triangle meshes contribute verified coverage");
  wall.geometry.setDrawRange(3, 3);
  assert.equal(culler.collect(scene, camera).has(hidden), false, "unrendered triangles must not cover a hole");
});

test("occlusion hooks retain shadow and other-camera draws, previous hooks, and cleanup after errors", () => {
  const { scene, camera, wall, hidden, culler } = fixture();
  const calls = [];
  const previous = (...args) => calls.push(args);
  let hook = previous;
  const renderer = {
    getRenderObjectFunction: () => hook,
    setRenderObjectFunction: (next) => {
      hook = next;
    },
    renderObject: previous,
  };
  const shadowCamera = new THREE.PerspectiveCamera();
  renderWithOcclusion(renderer, scene, camera, culler, () => {
    hook(wall, scene, camera);
    hook(hidden, scene, camera);
    hook(hidden, scene, shadowCamera);
    hook(hidden, new THREE.Scene(), camera);
  });
  assert.equal(calls.length, 3);
  assert.equal(
    calls.some(([object, , view]) => object === hidden && view === shadowCamera),
    true,
  );
  assert.equal(hook, previous);
  assert.equal(hidden.visible, true);
  assert.throws(
    () =>
      renderWithOcclusion(renderer, scene, camera, culler, () => {
        throw new Error("draw failure");
      }),
    /draw failure/,
  );
  assert.equal(hook, previous);
});

test("renderer culls against the inspector master viewpoint, separately from the wireframe camera", () => {
  const { scene, wall, hidden } = fixture();
  let hook = null;
  const draws = [];
  const renderer = {
    getRenderObjectFunction: () => hook,
    setRenderObjectFunction: (next) => {
      hook = next;
    },
    setPixelRatio() {},
    setSize() {},
    renderObject: (object, _scene, camera) => draws.push([object, camera]),
    render: (subject, camera) =>
      subject.traverseVisible((object) => {
        if (object instanceof THREE.Mesh && object.layers.test(camera.layers))
          (hook ?? renderer.renderObject)(object, subject, camera);
      }),
  };
  const settings = {
    camera: {
      id: "camera-1",
      projection: "perspective",
      position: [0, 0, 10],
      target: [0, 0, 0],
      fov: 60,
      near: 0.1,
      far: 100,
      zoom: 1,
    },
    renderer: { occlusionCulling: true, postProcessing: false },
  };
  const core = new ThreeRendererCore(renderer, scene, settings, {});
  core.resize(640, 360, 1);
  core.applyCameraSettings(settings);
  core.inspectorCameraInitialized = true;
  core.inspectorTarget.set(0, 0, 0);
  core.inspectorCamera.position.set(12, 0, 0);
  core.render("camera");
  assert.deepEqual(
    draws.map(([object]) => object),
    [wall],
  );
  draws.length = 0;
  core.render("inspector");
  assert.equal(
    draws.some(([object]) => object === hidden),
    true,
  );
  assert.ok(draws.every(([, camera]) => camera === core.inspectorCamera));
  draws.length = 0;
  core.inspectorCamera.position.set(0, 0, 10);
  core.render("inspector");
  assert.equal(
    draws.some(([object]) => object === hidden),
    false,
  );
  core.settings.renderer.occlusionCulling = false;
  draws.length = 0;
  core.render("inspector");
  assert.equal(
    draws.some(([object]) => object === hidden),
    true,
  );
  assert.equal(hook, null);
});

test("preview handles composite after transparent content and post processing", async () => {
  const { ThreeTransformHandles } = await server.ssrLoadModule("/core/engine/three-transform-handles.ts");
  const { renderPipelineSettingsSignature } = await server.ssrLoadModule("/core/engine/three-renderer-core.ts");
  for (const postProcessing of [false, true])
    for (const occlusionCulling of [false, true]) {
      const scene = new THREE.Scene();
      const object = new THREE.Mesh(
        new THREE.PlaneGeometry(4, 3),
        new THREE.MeshBasicNodeMaterial({ transparent: true, opacity: 0.7 }),
      );
      object.renderOrder = Number.MAX_SAFE_INTEGER;
      scene.add(object);
      const draws = [];
      const renderer = {
        autoClear: true,
        setPixelRatio() {},
        setSize() {},
        async dispose() {},
        render(subject, camera) {
          subject.updateMatrixWorld(true);
          draws.push({ subject, camera, autoClear: this.autoClear });
        },
      };
      const settings = {
        camera: {
          id: "camera-1",
          projection: "perspective",
          position: [0, 0, 10],
          target: [0, 0, 0],
          fov: 60,
          near: 0.1,
          far: 100,
          zoom: 1,
        },
        renderer: { postProcessing, occlusionCulling },
      };
      const core = new ThreeRendererCore(renderer, scene, settings, {});
      const handles = new ThreeTransformHandles(core.previewOverlayScene);
      core.resize(640, 360, 1);
      core.applyCameraSettings(settings);
      handles.sync(object, core.camera, 360);
      if (postProcessing) {
        // Stand in only for GPU post effects; execute the actual preview routing.
        core.renderPipelineSignature = renderPipelineSettingsSignature(settings, core.camera.uuid);
        core.renderPipeline = {
          updateSettings() {},
          render() {
            renderer.render(scene, core.camera);
            draws.push({ postProcessed: true });
          },
          dispose() {},
        };
      }
      try {
        core.render("camera");
        assert.equal(handles.pickRoot.parent, core.previewOverlayScene);
        assert.equal(draws[0].subject, scene);
        if (postProcessing) assert.equal(draws[1].postProcessed, true);
        assert.equal(draws.at(-1).subject, core.previewOverlayScene);
        assert.equal(draws.at(-1).camera, core.camera);
        assert.equal(draws.at(-1).autoClear, false, "preserve the completed scene behind handles");
        assert.equal(renderer.autoClear, true);
        handles.pickRoot.traverse((handle) => {
          if (!handle.material) return;
          assert.equal(handle.material.depthTest, false);
          assert.equal(handle.material.depthWrite, false);
        });
        draws.length = 0;
        const exportCamera = core.createCameraForSize(640, 360);
        core.renderCamera(renderer, exportCamera, () => renderer.render(scene, exportCamera));
        assert.deepEqual(
          draws.map((draw) => draw.subject),
          [scene],
          "export excludes preview overlays",
        );
        draws.length = 0;
        core.render("inspector");
        assert.deepEqual(
          draws.map((draw) => draw.subject),
          [scene],
          "inspector excludes object transform handles",
        );
        handles.sync();
        draws.length = 0;
        core.settings.renderer.postProcessing = false;
        core.render("camera");
        assert.deepEqual(
          draws.map((draw) => draw.subject),
          [scene],
          "hidden handles skip the overlay pass",
        );
      } finally {
        handles.dispose();
        object.geometry.dispose();
        object.material.dispose();
        await core.dispose();
      }
    }
});

test("a failed preview overlay restores renderer clearing state", async () => {
  const { ThreeTransformHandles } = await server.ssrLoadModule("/core/engine/three-transform-handles.ts");
  const scene = new THREE.Scene();
  const object = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicNodeMaterial());
  scene.add(object);
  const renderer = {
    autoClear: true,
    setPixelRatio() {},
    setSize() {},
    async dispose() {},
    render(subject) {
      if (subject !== scene) throw new Error("overlay failed");
    },
  };
  const settings = {
    camera: {
      id: "camera-1",
      projection: "perspective",
      position: [0, 0, 10],
      target: [0, 0, 0],
      fov: 60,
      near: 0.1,
      far: 100,
      zoom: 1,
    },
    renderer: { postProcessing: false },
  };
  const core = new ThreeRendererCore(renderer, scene, settings, {});
  const handles = new ThreeTransformHandles(core.previewOverlayScene);
  core.resize(640, 360, 1);
  core.applyCameraSettings(settings);
  handles.sync(object, core.camera, 360);
  try {
    for (const autoClear of [true, false]) {
      renderer.autoClear = autoClear;
      assert.throws(() => core.render("camera"), /overlay failed/);
      assert.equal(renderer.autoClear, autoClear);
    }
  } finally {
    handles.dispose();
    object.geometry.dispose();
    object.material.dispose();
    await core.dispose();
  }
});
