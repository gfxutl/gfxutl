import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, after, test } from "node:test";
import { createServer } from "vite";
import * as THREE from "three/webgpu";
import { vec4 } from "three/tsl";

let server,
  cacheDir,
  MediaBuffer,
  OwnedResources,
  ByteLru,
  ExportWriteBridge,
  createExportDestination,
  fitImageSize,
  rasterImageSize,
  applyClipEffectNodes,
  createRenderPipeline;
before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "gfxutl-memory-"));
  server = await createServer({
    root: new URL("..", import.meta.url).pathname,
    configFile: false,
    cacheDir,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
  });
  ({ MediaBuffer } = await server.ssrLoadModule("/core/engine/media-buffer.ts"));
  ({ OwnedResources } = await server.ssrLoadModule("/core/engine/owned-resources.ts"));
  ({ ByteLru } = await server.ssrLoadModule("/core/byte-lru.ts"));
  ({ ExportWriteBridge } = await server.ssrLoadModule("/core/engine/export-write-bridge.ts"));
  ({ createExportDestination } = await server.ssrLoadModule("/core/interface/export-destination.ts"));
  ({ fitImageSize, rasterImageSize } = await server.ssrLoadModule("/core/engine/image-resolution.ts"));
  ({ applyClipEffectNodes } = await server.ssrLoadModule("/core/engine/clip-effect-nodes.ts"));
  ({ createRenderPipeline } = await server.ssrLoadModule("/core/engine/three-renderer-core.ts"));
});
after(async () => {
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

const source = (file) => ({ name: file.name, size: file.size, lastModified: file.lastModified, type: file.type });
async function load(buffer, id) {
  const file = new File([new Uint8Array(1)], id);
  await buffer.load(id, source(file), file);
}

test("100 effect replacements dispose every RTT and do not accumulate live owners", () => {
  const baseline = OwnedResources.live;
  for (let i = 0; i < 100; i++) {
    const owner = new OwnedResources();
    applyClipEffectNodes({
      resources: owner,
      sample: () => vec4(1),
      effects: [{ id: "blur", kind: "blur", params: { radius: i + 1 } }],
      filterMasks: {},
    });
    assert.equal(OwnedResources.live, baseline + 1);
    assert.ok(OwnedResources.gpuBytes > 0);
    owner.dispose();
    owner.dispose();
    assert.equal(OwnedResources.live, baseline);
  }
});

test("pipeline disposal also disposes passes, AO, bloom, DOF and FXAA", () => {
  const baseline = OwnedResources.live;
  for (let i = 0; i < 30; i++) {
    const pipeline = createRenderPipeline(
      { toneMapping: THREE.NoToneMapping, outputColorSpace: THREE.SRGBColorSpace },
      new THREE.Scene(),
      new THREE.PerspectiveCamera(),
      { renderer: { bloomStrength: 1, gtaoEnabled: true, depthOfFieldEnabled: true, fxaa: true } },
    );
    assert.equal(OwnedResources.live, baseline + 6);
    pipeline.dispose();
    assert.equal(OwnedResources.live, baseline);
  }
});

test("eviction accounts for decoded bytes and releases entries, instances and file references", async () => {
  let disposed = 0;
  const buffer = new MediaBuffer(128);
  for (let i = 0; i < 20; i++) {
    await load(buffer, String(i));
    buffer.instantiateSync(
      String(i),
      "pixels",
      () => new Uint8Array(96),
      () => disposed++,
    );
    buffer.reconcile();
    assert.ok(buffer.usedBytes <= 128);
    assert.equal(buffer.entries.size, 1);
  }
  assert.equal(disposed, 19);
  buffer.clear();
  assert.equal(buffer.state().instanceCount, 0);
  assert.equal(buffer.state().sourceBytes, 0);
  assert.equal(disposed, 20);
});

test("large disk-backed File size does not preclude a small decoded working set", async () => {
  const buffer = new MediaBuffer(128);
  const file = new File(["x"], "large.mp4");
  Object.defineProperty(file, "size", { value: 2 ** 32 });
  await buffer.load("large", source(file), file);
  buffer.instantiateSync(
    "large",
    "working-set",
    () => new Uint8Array(64),
    () => {},
  );
  assert.equal(buffer.usedBytes, 64);
  assert.equal(buffer.state().cpuBytes, 64);
  assert.equal(buffer.state().sourceBytes, 2 ** 32);
  buffer.clear();
});

test("active working-set pressure stops prefetch and reports its excess", async () => {
  const buffer = new MediaBuffer(128);
  await load(buffer, "active");
  buffer.instantiateSync(
    "active",
    "pixels",
    () => new Uint8Array(160),
    () => {},
  );
  const state = buffer.setGraph({
    revision: 1,
    roots: ["active"],
    nodes: [
      { assetId: "active", active: true, size: 1, priority: 0 },
      { assetId: "future", active: false, size: 64, priority: 1 },
    ],
    edges: [],
  });
  assert.deepEqual(state.requestedAssetIds, []);
  assert.deepEqual(state.skippedAssetIds, ["future"]);
  assert.equal(state.overBudgetBytes, 32);
  buffer.clear();
});

test("release during retained work waits, then disposes exactly once", async () => {
  const buffer = new MediaBuffer(128);
  let disposed = 0;
  await load(buffer, "a");
  buffer.instantiateSync(
    "a",
    "input",
    () => new Uint8Array(8),
    () => disposed++,
  );
  const release = buffer.retain("a");
  buffer.release("a");
  assert.equal(disposed, 0);
  release();
  release();
  assert.equal(disposed, 1);
  assert.equal(buffer.has("a"), false);
});

test("a pending decode cannot repopulate a cleared project", async () => {
  const buffer = new MediaBuffer(128);
  let resolve,
    disposed = 0;
  await load(buffer, "a");
  const pending = buffer.instantiate(
    "a",
    "decode",
    () =>
      new Promise((r) => {
        resolve = r;
      }),
    () => disposed++,
  );
  buffer.clear();
  resolve(new Uint8Array(8));
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(disposed, 1);
  assert.equal(buffer.has("a"), false);
});

test("byte LRU evicts by recency and rejects oversized entries", () => {
  const cache = new ByteLru(10);
  cache.set("a", 1, 4);
  cache.set("b", 2, 4);
  cache.get("a");
  cache.set("c", 3, 4);
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.usedBytes, 8);
  cache.set("large", 4, 11);
  assert.equal(cache.get("large"), undefined);
  cache.clear();
  assert.equal(cache.usedBytes, 0);
});

test("export writer transfers one bounded chunk at a time and preserves seek positions", async () => {
  const sent = [];
  const bridge = new ExportWriteBridge((sequence, target, data, position) =>
    sent.push({ sequence, target, data, position }),
  );
  const writing = bridge.write("media", new Uint8Array(2 * 1024 * 1024 + 3), 7);
  await Promise.resolve();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].data.byteLength, 1024 * 1024);
  bridge.ack(sent[0].sequence);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sent.length, 2);
  bridge.ack(sent[1].sequence);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sent.length, 3);
  bridge.ack(sent[2].sequence);
  await writing;
  assert.deepEqual(
    sent.map((x) => x.position),
    [7, 1048583, 2097159],
  );
});

test("export write cancellation and destination failure reject blocked writes", async () => {
  let sequence;
  const bridge = new ExportWriteBridge((id) => {
    sequence = id;
  });
  const failed = bridge.write("media", new Uint8Array(1), 0);
  bridge.ack(sequence, "disk full");
  await assert.rejects(failed, /disk full/);
  const canceled = bridge.write("media", new Uint8Array(1), 0);
  bridge.abort();
  await assert.rejects(canceled, { name: "AbortError" });
});

test("file output writes positions directly, closes once and aborts failed output", async () => {
  const writes = [];
  let closes = 0,
    aborts = 0;
  const handle = {
    async createWritable() {
      return {
        async write(chunk) {
          writes.push(chunk);
        },
        async close() {
          closes++;
        },
        async abort() {
          aborts++;
        },
      };
    },
  };
  const destination = await createExportDestination(handle);
  await destination.write(new Uint8Array([1, 2]), 10);
  assert.equal(await destination.finish("video/mp4"), undefined);
  assert.equal(writes[0].position, 10);
  assert.equal(closes, 1);
  const failed = await createExportDestination(handle);
  await failed.abort();
  assert.equal(aborts, 1);
});

test("memory output fallback supports seeking and rejects writes above 64 MiB", async () => {
  const destination = await createExportDestination();
  await destination.write(new Uint8Array([1, 2, 3]), 0);
  await destination.write(new Uint8Array([9]), 1);
  await assert.rejects(destination.write(new Uint8Array([0]), 64 * 1024 * 1024), /64 MiB/);
  assert.deepEqual(
    new Uint8Array(await (await destination.finish("video/webm")).arrayBuffer()),
    new Uint8Array([1, 9, 3]),
  );
});

test("preview dimensions preserve aspect ratio without upscaling and headers retain original size", async () => {
  assert.deepEqual(fitImageSize(7680, 4320, 1920), { width: 1920, height: 1080 });
  assert.deepEqual(fitImageSize(100, 50, 1920), { width: 100, height: 50 });
  assert.deepEqual(fitImageSize(7680, 4320, Infinity), { width: 7680, height: 4320 });
  const png = new Uint8Array(24),
    data = new DataView(png.buffer);
  data.setUint32(0, 0x89504e47);
  png.set(new TextEncoder().encode("IHDR"), 12);
  data.setUint32(16, 7680);
  data.setUint32(20, 4320);
  assert.deepEqual(await rasterImageSize(new Blob([png])), { width: 7680, height: 4320 });
  assert.equal(await rasterImageSize(new Blob(["unknown"])), undefined);
});

test("S3 file cache shares concurrent downloads, enforces fallback size, and preserves pinned files on disposal", async () => {
  const { S3MediaSource, retainRemoteFile } = await server.ssrLoadModule("/core/interface/s3-media-source.ts");
  const source = new S3MediaSource({
    endpoint: "https://storage.example.test",
    region: "test",
    bucket: "media",
    prefix: "",
    pathStyle: true,
    accessKeyId: "test",
    secretAccessKey: "test",
  });
  let downloads = 0;
  source.client.fetch = async () => {
    downloads++;
    return new Response("bytes");
  };
  const [a, b] = await Promise.all([source.getFile("a"), source.getFile("a")]);
  assert.equal(a, b);
  assert.equal(downloads, 1);
  assert.equal(source.files.size, 0);
  const release = retainRemoteFile(a);
  source.dispose();
  assert.equal(source.cachedFiles.size, 1);
  release();
  assert.equal(source.cachedFiles.size, 0);
  await assert.rejects(source.getFile("b"), { name: "AbortError" });
  const bounded = new S3MediaSource({
    endpoint: "https://storage.example.test",
    region: "test",
    bucket: "media",
    prefix: "",
    pathStyle: true,
    accessKeyId: "test",
    secretAccessKey: "test",
  });
  bounded.client.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < 65; i++) controller.enqueue(new Uint8Array(1024 * 1024));
          controller.close();
        },
      }),
    );
  await assert.rejects(bounded.getFile("large"), /ストレージ/);
  bounded.dispose();
});

test("loading another asset never evicts an active oversized layer", async () => {
  const buffer = new MediaBuffer(128);
  await load(buffer, "a");
  buffer.instantiateSync(
    "a",
    "pixels",
    () => new Uint8Array(160),
    () => {},
  );
  buffer.setGraph({
    revision: 1,
    roots: ["a", "b"],
    nodes: [
      { assetId: "a", active: true, size: 1, priority: 0 },
      { assetId: "b", active: true, size: 1, priority: 1 },
    ],
    edges: [],
  });
  await load(buffer, "b");
  buffer.instantiateSync(
    "b",
    "pixels",
    () => new Uint8Array(32),
    () => {},
  );
  buffer.reconcile();
  assert.equal(buffer.has("a"), true);
  assert.equal(buffer.has("b"), true);
  assert.equal(buffer.state().overBudgetBytes, 64);
  buffer.clear();
});

test("new-generation background requests wait behind project reset", async () => {
  const { stripTypeScriptTypes } = await import("node:module");
  const source = await readFile(new URL("../core/engine/media.worker.ts", import.meta.url), "utf8");
  const code = source.match(/^function enqueueMessage\([\s\S]*?^}/m)[0];
  const queue = [{ type: "inspect-image", generation: 0 }];
  let background = 0;
  const lane = {
    cancelAll() {},
    enqueue() {
      background++;
    },
  };
  const enqueue = new Function(
    "messageQueue",
    "timelineThumbnailLane",
    "audioWaveformLane",
    `let projectGeneration = 0, requestedGeneration = 0, previewRenderRevision = 0, appliedPreviewRenderRevision = 0, drainingMessages = true, exclusiveMediaOperation = false, activeQueuedMessage; const canceledThumbnailRequests = new Set(); ${stripTypeScriptTypes(code, { mode: "transform" })}; return enqueueMessage;`,
  )(queue, lane, lane);
  enqueue({ type: "project-reset", generation: 1 });
  enqueue({ type: "media-thumbnail", generation: 1, requestId: "new", timeline: { width: 100, height: 100 } });
  assert.deepEqual(
    queue.map((message) => message.type),
    ["project-reset", "media-thumbnail"],
  );
  assert.equal(background, 0);
});

test("export hydrates current assets lazily and retires old decoded working sets", async () => {
  const { stripTypeScriptTypes } = await import("node:module");
  const { collectExportAssetIds } = await server.ssrLoadModule("/core/interface/export-resources.ts");
  const sourceText = await readFile(new URL("../core/engine/media.worker.ts", import.meta.url), "utf8");
  const code = sourceText.match(/^async function prepareExportAssets\([\s\S]*?^}/m)[0];
  const buffer = new MediaBuffer(128),
    registrations = new Map(),
    hydrated = [],
    registry = new Map();
  const clips = Array.from({ length: 20 }, (_, index) => {
    const id = String(index),
      file = new File(["x"], id);
    registrations.set(id, { file, source: source(file), kind: "video" });
    return { id, assetId: id, start: index * 10, duration: 10, masks: [] };
  });
  const prepare = new Function(
    "collectExportAssetIds",
    "mediaBuffer",
    "exportMediaFiles",
    "bufferedAssets",
    "hydrateBufferedAsset",
    `let exportAssetSignature = ""; const standaloneObjects = new Map(), graphics = { applySettings() {} }; ${stripTypeScriptTypes(code, { mode: "transform" })}; return prepareExportAssets;`,
  )(collectExportAssetIds, buffer, registrations, registry, async (id) => {
    hydrated.push(id);
    buffer.instantiateSync(
      id,
      "decoded",
      () => new Uint8Array(96),
      () => {},
    );
  });
  const settings = { background: {} };
  await prepare(clips, settings, 0);
  assert.deepEqual(hydrated, ["0"]);
  await prepare(clips, settings, 1);
  assert.deepEqual(hydrated, ["0"]);
  for (let i = 1; i < 20; i++) {
    await prepare(clips, settings, i * 10);
    assert.ok(buffer.usedBytes <= 128);
  }
  assert.equal(buffer.entries.size, 1);
  assert.equal(hydrated.length, 20);
  buffer.clear();
});

test("plugin teardown releases owned resources, preserves shared meshes, and cleans failed activation", async () => {
  const { RendererPluginRuntime } = await server.ssrLoadModule("/core/engine/renderer-plugin-runtime.ts");
  const scene = new THREE.Scene();
  const runtime = new RendererPluginRuntime({ context: () => ({ scene }), requestRender() {}, state() {} });
  globalThis.__gfxutlPluginTest = { geometry: 0, material: 0, extra: 0 };
  const code = `const __gfxutlPluginExports = { default: { activate(api) {
    const geometry = new api.three.BoxGeometry(); const material = new api.three.MeshBasicMaterial();
    geometry.addEventListener("dispose", () => globalThis.__gfxutlPluginTest.geometry++);
    material.addEventListener("dispose", () => globalThis.__gfxutlPluginTest.material++);
    api.own({ dispose() { globalThis.__gfxutlPluginTest.extra++; } });
    api.addObject(new api.three.Mesh(geometry, material));
  } } };`;
  try {
    await runtime.load({ id: "a", code });
    await runtime.clear();
    assert.deepEqual(globalThis.__gfxutlPluginTest, { geometry: 1, material: 1, extra: 1 });
    assert.equal(scene.children.length, 0);
    const failed = await runtime.load({
      id: "b",
      code: code.replace(
        "api.addObject(new api.three.Mesh(geometry, material));",
        'api.addObject(new api.three.Mesh(geometry, material)); throw new Error("activation failed");',
      ),
    });
    assert.equal(failed.status, "error");
    assert.equal(scene.children.length, 0);
    assert.deepEqual(globalThis.__gfxutlPluginTest, { geometry: 2, material: 2, extra: 2 });
    const shared = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    scene.add(shared);
    let disposals = 0;
    shared.geometry.addEventListener("dispose", () => disposals++);
    globalThis.__gfxutlSharedMesh = shared;
    await runtime.load({
      id: "shared",
      code: "const __gfxutlPluginExports = { default: { activate(api) { api.addObject(globalThis.__gfxutlSharedMesh.clone()); } } };",
    });
    await runtime.clear();
    assert.equal(disposals, 0);
    assert.equal(scene.children.length, 1);
    shared.geometry.dispose();
    shared.material.dispose();
  } finally {
    delete globalThis.__gfxutlPluginTest;
    delete globalThis.__gfxutlSharedMesh;
  }
});

test("shared GPU resources survive until their last owner releases them", () => {
  const first = new OwnedResources(),
    second = new OwnedResources();
  let disposed = 0;
  const shared = {
    dispose() {
      disposed++;
    },
  };
  first.own(shared);
  second.own(shared);
  first.dispose();
  assert.equal(disposed, 0);
  second.dispose();
  assert.equal(disposed, 1);
});
