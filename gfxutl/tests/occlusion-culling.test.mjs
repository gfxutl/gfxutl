import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import * as THREE from "three/webgpu";
import { createServer } from "vite";

let server, cacheDir, OcclusionCuller, renderWithOcclusion, ThreeRendererCore;
before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "gfxutl-occlusion-test-"));
  server = await createServer({ configFile: false, cacheDir, server: { middlewareMode: true, watch: null, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: "custom", logLevel: "error" });
  ({ OcclusionCuller, renderWithOcclusion } = await server.ssrLoadModule("/core/engine/occlusion-culling.ts"));
  ({ ThreeRendererCore } = await server.ssrLoadModule("/core/engine/three-renderer-core.ts"));
});
after(async () => { await server?.close(); if (cacheDir) await rm(cacheDir, { recursive: true, force: true }); });

function fixture(orthographic = false) {
  const scene = new THREE.Scene();
  const camera = orthographic ? new THREE.OrthographicCamera(-8, 8, 4.5, -4.5, 0.1, 100) : new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
  camera.position.set(0, 0, 10); camera.lookAt(0, 0, 0); camera.updateProjectionMatrix();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 0.5), new THREE.MeshBasicNodeMaterial());
  wall.position.z = 2; wall.name = "wall";
  const hidden = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicNodeMaterial()); hidden.name = "hidden";
  scene.add(wall, hidden);
  return { scene, camera, wall, hidden, culler: new OcclusionCuller() };
}

test("occlusion is conservative and updates immediately for each camera and scene pose", () => {
  for (const orthographic of [false, true]) {
    const { scene, camera, wall, hidden, culler } = fixture(orthographic);
    assert.deepEqual([...culler.collect(scene, camera)], [hidden]);
    assert.equal(hidden.visible, true);
    camera.position.set(12, 0, 0); camera.lookAt(0, 0, 0);
    assert.equal(culler.collect(scene, camera).has(hidden), false);
    camera.position.set(0, 0, 10); camera.lookAt(0, 0, 0);
    assert.equal(culler.collect(scene, camera).has(hidden), true);
    wall.visible = false;
    assert.equal(culler.collect(scene, camera).has(hidden), false);
    wall.visible = true;
    hidden.position.x = orthographic ? 3.8 : 5;
    assert.equal(culler.collect(scene, camera).has(hidden), false, "partly visible bounds must survive");
    hidden.position.x = 0;
    const parent = new THREE.Group(); scene.add(parent); parent.add(wall); parent.position.x = 10;
    assert.equal(culler.collect(scene, camera).has(hidden), false);
    parent.position.x = 0;
    assert.equal(culler.collect(scene, camera).has(hidden), true);
    parent.visible = false;
    assert.equal(culler.collect(scene, camera).has(hidden), false);
  }
});

test("alpha holes, transmission, clipping, overlays and displaced meshes never become unsafe occluders", () => {
  const mutations = [
    (m) => { m.transparent = true; m.opacity = 0.5; },
    (m) => { m.alphaTest = 0.5; },
    (m) => { m.map = new THREE.Texture(); },
    (m) => { m.wireframe = true; },
    (m) => { m.depthWrite = false; },
    (m) => { m.depthTest = false; },
    (m) => { m.polygonOffset = true; },
    (m) => { m.blending = THREE.AdditiveBlending; },
    (m) => { m.colorNode = {}; },
    (m) => { m.opacityNode = {}; },
    (m) => { m.positionNode = {}; },
    (m) => { m.transmissionNode = {}; },
    (m) => { m.clippingPlanes = [new THREE.Plane()]; },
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
  const clipped = new THREE.ClippingGroup(); scene.add(clipped); clipped.add(wall);
  assert.equal(culler.collect(scene, camera).has(hidden), false);
});

test("actual scene materials occlude while bounds refresh for changed and replaced geometry attributes", async () => {
  const { ThreeSceneCore } = await server.ssrLoadModule("/core/engine/three-scene-core.ts");
  const { scene, camera, wall, hidden, culler } = fixture();
  const core = new ThreeSceneCore(scene);
  scene.remove(wall);
  try {
    const object = await core.upsert({ id: "occluder", geometry: { id: "box", kind: "box" }, material: { kind: "standard" }, transform: { position: [0, 0, 2], scale: [8, 8, 0.5] } });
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
  } finally { core.dispose(); }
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
  assert.equal(culler.collect(scene, camera).has(hidden), true, "mirror transforms match the renderer's front-face convention");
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
  const renderer = { getRenderObjectFunction: () => hook, setRenderObjectFunction: (next) => { hook = next; }, renderObject: previous };
  const shadowCamera = new THREE.PerspectiveCamera();
  renderWithOcclusion(renderer, scene, camera, culler, () => {
    hook(wall, scene, camera);
    hook(hidden, scene, camera);
    hook(hidden, scene, shadowCamera);
    hook(hidden, new THREE.Scene(), camera);
  });
  assert.equal(calls.length, 3);
  assert.equal(calls.some(([object, , view]) => object === hidden && view === shadowCamera), true);
  assert.equal(hook, previous);
  assert.equal(hidden.visible, true);
  assert.throws(() => renderWithOcclusion(renderer, scene, camera, culler, () => { throw new Error("draw failure"); }), /draw failure/);
  assert.equal(hook, previous);
});

test("renderer culls against the inspector master viewpoint, separately from the wireframe camera", () => {
  const { scene, wall, hidden } = fixture();
  let hook = null;
  const draws = [];
  const renderer = {
    getRenderObjectFunction: () => hook, setRenderObjectFunction: (next) => { hook = next; },
    setPixelRatio() {}, setSize() {},
    renderObject: (object, _scene, camera) => draws.push([object, camera]),
    render: (subject, camera) => subject.traverseVisible((object) => {
      if (object instanceof THREE.Mesh && object.layers.test(camera.layers)) (hook ?? renderer.renderObject)(object, subject, camera);
    }),
  };
  const settings = { camera: { id: "camera-1", projection: "perspective", position: [0, 0, 10], target: [0, 0, 0], fov: 60, near: 0.1, far: 100, zoom: 1 }, renderer: { occlusionCulling: true, postProcessing: false } };
  const core = new ThreeRendererCore(renderer, scene, settings, {});
  core.resize(640, 360, 1); core.applyCameraSettings(settings);
  core.inspectorCameraInitialized = true;
  core.inspectorTarget.set(0, 0, 0);
  core.inspectorCamera.position.set(12, 0, 0);
  core.render("camera");
  assert.deepEqual(draws.map(([object]) => object), [wall]);
  draws.length = 0;
  core.render("inspector");
  assert.equal(draws.some(([object]) => object === hidden), true);
  assert.ok(draws.every(([, camera]) => camera === core.inspectorCamera));
  draws.length = 0;
  core.inspectorCamera.position.set(0, 0, 10);
  core.render("inspector");
  assert.equal(draws.some(([object]) => object === hidden), false);
  core.settings.renderer.occlusionCulling = false;
  draws.length = 0;
  core.render("inspector");
  assert.equal(draws.some(([object]) => object === hidden), true);
  assert.equal(hook, null);
});
