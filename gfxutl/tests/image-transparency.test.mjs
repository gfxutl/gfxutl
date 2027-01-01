import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import * as THREE from "three/webgpu";
import * as tsl from "three/tsl";
import { createServer } from "vite";

let server, cacheDir, functions;
const imageSurfaces = new Map();
const scene = new THREE.Scene();

before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "gfxutl-image-alpha-test-"));
  server = await createServer({
    configFile: false,
    cacheDir,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
  });
  const bindings = {
    THREE,
    ...tsl,
    textureNode: tsl.texture,
    imageSurfaces,
    timelineRoots: new Map(),
    graphics: { scene },
    mediaBuffer: { instantiateSync: (_asset, _key, create) => create() },
  };
  for (const name of [
    "owned-resources",
    "effect-optimization",
    "effect-color-bindings",
    "clip-effect-nodes",
    "clip-mask-nodes",
    "filter-region-nodes",
    "visual-opacity",
  ]) {
    Object.assign(bindings, await server.ssrLoadModule(`/core/engine/${name}.ts`));
  }
  // Execute the worker's real surface and material lifecycle with Three.js
  // textures and shader nodes. No GPU, browser or codec is needed.
  const source = await readFile(new URL("../core/engine/media.worker.ts", import.meta.url), "utf8");
  const names = [
    "fittedPlaneSize",
    "visualEffectSignature",
    "applyColorGrading",
    "createVisualMaterial",
    "meshDeformedPosition",
    "needsDenseVisualGeometry",
    "createVisualPlaneGeometry",
    "refreshVisualMaterial",
    "applyVisualTransform",
    "ensureImageSurface",
  ];
  const selected = names
    .map((name) => {
      const match = source.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, "m"));
      assert.ok(match, `${name} exists`);
      return match[0];
    })
    .join("\n");
  functions = new Function(
    ...Object.keys(bindings),
    `${stripTypeScriptTypes(selected, { mode: "transform" })}\nreturn { ${names.join(", ")} };`,
  )(...Object.values(bindings));
});

after(async () => {
  for (const surface of imageSurfaces.values()) {
    surface.texture.dispose();
    surface.mesh.material.dispose();
    surface.mesh.geometry.dispose();
  }
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

function clip() {
  return {
    id: "image",
    assetId: "png",
    opacity: 100,
    effects: [],
    masks: [],
    colorGrading: { enabled: false },
    positionX: 0,
    positionY: 0,
    positionZ: 0,
    rotation: 0,
    scale: 100,
    scaleX: 100,
    scaleY: 100,
  };
}

test("image alpha survives full opacity, animated opacity and effect material rebuilds", () => {
  const current = clip();
  const surface = functions.ensureImageSurface(current, {
    bitmap: { width: 2, height: 2 },
    bitmapFlipY: true,
    width: 2,
    height: 2,
  });
  for (const effects of [
    [],
    [{ id: "tint", kind: "tint", enabled: true, params: { red: 50, green: 100, blue: 100 } }],
    [],
  ]) {
    current.effects = effects;
    functions.refreshVisualMaterial(surface, current);
    for (const opacity of [100, 35, 100]) {
      current.opacity = opacity;
      functions.applyVisualTransform(surface.mesh, surface.mesh.material, current);
      assert.equal(surface.mesh.material.transparent, true, "source alpha must blend at every opacity");
      assert.equal(surface.mesh.material.depthWrite, false, "transparent pixels must not hide lower layers");
      assert.equal(surface.mesh.material.userData.gfxOpacityNode.value, opacity / 100);
    }
    if (effects.length) assert.ok(surface.mesh.material.colorNode, "exercise the effect shader path");
    else assert.equal(surface.mesh.material.map, surface.texture, "exercise the direct texture path");
  }
});

test("ordinary video textures retain opaque rendering at full opacity", () => {
  const texture = new THREE.VideoFrameTexture();
  const current = clip();
  const material = functions.createVisualMaterial(texture, current);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), material);
  for (const opacity of [100, 35, 100]) {
    current.opacity = opacity;
    functions.applyVisualTransform(mesh, material, current);
    assert.equal(material.transparent, opacity < 100);
    assert.equal(material.depthWrite, opacity === 100);
  }
  mesh.geometry.dispose();
  material.dispose();
  texture.dispose();
});

test("brightness edits update a scalar uniform without rebuilding the material graph", () => {
  const current = clip();
  current.effects = [{ id: "brightness", kind: "brightness", enabled: true, params: { amount: 10 } }];
  const texture = new THREE.VideoFrameTexture();
  const material = functions.createVisualMaterial(texture, current);
  const surface = {
    mesh: new THREE.Mesh(new THREE.PlaneGeometry(), material),
    texture,
    aspect: 1,
    effectSignature: functions.visualEffectSignature(current),
  };
  current.effects = [{ ...current.effects[0], params: { amount: 80 } }];
  functions.refreshVisualMaterial(surface, current);
  assert.equal(surface.mesh.material, material);
  assert.equal(material.userData.gfxEffectColors.scalars.get("brightness:amount").node.value, 80);
  surface.mesh.geometry.dispose();
  material.dispose();
  texture.dispose();
});

test("animated grading, blur, mask and filter region retain the visual material", () => {
  const current = clip();
  current.colorGrading = { enabled: true, exposure: 1 };
  current.masks = [
    { id: "mask", enabled: true, shape: "ellipse", x: 50, y: 50, width: 50, height: 50, feather: 0, opacity: 100 },
  ];
  current.effects = [
    {
      id: "blur",
      enabled: true,
      kind: "blur",
      params: { radius: 4 },
      filterRegion: { centerX: 0.5, centerY: 0.5, width: 0.5, height: 0.5, rotation: 0, opacity: 1, aspect: 16 / 9 },
    },
  ];
  const texture = new THREE.VideoFrameTexture();
  const material = functions.createVisualMaterial(texture, current);
  const surface = {
    mesh: new THREE.Mesh(new THREE.PlaneGeometry(), material),
    texture,
    aspect: 1,
    effectSignature: functions.visualEffectSignature(current),
  };
  const version = material.version;
  current.colorGrading.exposure = 2;
  current.masks = [{ ...current.masks[0], x: 75 }];
  current.effects = [
    {
      ...current.effects[0],
      params: { radius: 10 },
      filterRegion: { ...current.effects[0].filterRegion, centerX: 0.6 },
    },
  ];
  functions.refreshVisualMaterial(surface, current);
  assert.equal(surface.mesh.material, material);
  assert.equal(material.version, version);
  assert.equal(material.userData.gfxEffectColors.scalars.get("blur:radius").node.value, 10);
  surface.mesh.geometry.dispose();
  material.dispose();
  texture.dispose();
});
