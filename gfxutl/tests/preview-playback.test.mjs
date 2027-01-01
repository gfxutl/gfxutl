import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { before, after, test } from "node:test";
import { createServer } from "vite";
import * as THREE from "three/webgpu";

let server,
  cacheDir,
  SequentialSampleCursor,
  PreviewPerformance,
  AdaptivePreviewQuality,
  DecodedPreviewQueue,
  GpuFrameRetirement,
  PresentedPreviewFrame,
  EffectColorBindings,
  maskStructure,
  shaderEffectStructure,
  ThreeRendererCore,
  createRenderPipeline,
  renderPipelineSettingsSignature,
  EngineClient,
  resolveAudioProcessing;
const worker = await readFile(new URL("../core/engine/media.worker.ts", import.meta.url), "utf8");
const controller = await readFile(new URL("../core/interface/editor-controller.ts", import.meta.url), "utf8");
before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "gfxutl-playback-"));
  server = await createServer({
    configFile: false,
    cacheDir,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
  });
  ({ SequentialSampleCursor } = await server.ssrLoadModule("/core/engine/sequential-sample-cursor.ts"));
  ({ PreviewPerformance, AdaptivePreviewQuality } = await server.ssrLoadModule("/core/engine/preview-performance.ts"));
  ({ DecodedPreviewQueue } = await server.ssrLoadModule("/core/engine/decoded-preview-queue.ts"));
  ({ GpuFrameRetirement } = await server.ssrLoadModule("/core/engine/gpu-frame-retirement.ts"));
  ({ PresentedPreviewFrame } = await server.ssrLoadModule("/core/engine/presented-preview-frame.ts"));
  ({ EffectColorBindings, maskStructure, shaderEffectStructure } = await server.ssrLoadModule(
    "/core/engine/effect-color-bindings.ts",
  ));
  ({ ThreeRendererCore, createRenderPipeline, renderPipelineSettingsSignature } = await server.ssrLoadModule(
    "/core/engine/three-renderer-core.ts",
  ));
  ({ EngineClient } = await server.ssrLoadModule("/core/interface/engine-client.ts"));
  ({ resolveAudioProcessing } = await server.ssrLoadModule("/core/interface/audio-processing.ts"));
});
after(async () => {
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});
const turn = () => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
class Sample {
  closed = 0;
  constructor(timestamp, duration = 1 / 30) {
    this.timestamp = timestamp;
    this.duration = duration;
  }
  clone() {
    assert.equal(this.closed, 0);
    return new Sample(this.timestamp, this.duration);
  }
  close() {
    assert.equal(this.closed++, 0, "sample ownership is released exactly once");
  }
}
function functions(names, bindings) {
  bindings.presentedPreviewFrame ??= new PresentedPreviewFrame();
  bindings.previewFrameKey ??= (time) => String(time);
  vm.createContext(bindings);
  const source = names
    .map((name) => {
      const match = worker.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, "m"));
      assert.ok(match, name);
      return match[0];
    })
    .join("\n");
  vm.runInContext(stripTypeScriptTypes(source, { mode: "transform" }), bindings);
  return bindings;
}
function previewSeekProbe(overrides = {}) {
  const clip = { id: "video", assetId: "asset", start: 0, offset: 0, speed: 100, visible: true };
  const surface = {
    mesh: { visible: true },
    frame: null,
    timestamp: -Infinity,
    requestedTime: -Infinity,
    texture: { setFrame() {} },
  };
  return functions(
    ["render", "renderRealtime", "decodeVideoSurfaceSample", "updateVideoSurfaces", "enqueueMessage", "drainMessages"],
    {
      THREE,
      performance,
      projectGeneration: 0,
      requestedGeneration: 0,
      previewRenderRevision: 0,
      appliedPreviewRenderRevision: 0,
      previewFocusClipId: undefined,
      previewView: "camera",
      previewFps: 30,
      lastTimelineTime: 0,
      playbackActive: false,
      frameTiming: undefined,
      cachedPreviewSurface: null,
      ramPreviewEnabled: false,
      sceneSettings: { renderer: {} },
      latestGpuMs: undefined,
      frameTimingLastSubmitMs: 0,
      lastPreviewCaptureMs: 0,
      canvas: null,
      transformHandles: null,
      transformHandleClipId: undefined,
      cameraHandles: null,
      textCaretState: undefined,
      adaptivePreviewQuality: { update: () => 1 },
      graphics: { setObjectPreviewActive() {}, setPerformanceScale() {}, render() {} },
      videoSurfaces: new Map([[clip.id, surface]]),
      mediaRuntimes: new Map(),
      reportedVideoClips: new Set(),
      renderTimeline: new Map([[clip.id, clip]]),
      currentRenderTimeline: () => [clip],
      evaluateClipsAtTime: (clips) => clips,
      createRenderFrameIndex: (clips) => ({
        activeClips: clips,
        residentClips: clips,
        videoIds: new Set([clip.id]),
      }),
      ensureVideoSurface: () => surface,
      removeVideoSurface() {},
      parkTimelineRoot: (root) => {
        root.visible = false;
      },
      applyVisualTransform() {},
      applyTextureCrop() {},
      async updateTimelineSceneObjects() {},
      updateImageSurfaces() {},
      updateModelSurfaces() {},
      updateParticleSurfaces() {},
      applyTimelineHierarchy() {},
      reportActiveSceneObjectCount() {},
      syncTextCaret() {},
      pluginRuntime: { hasFrameHooks: false, async runFrame() {} },
      frameRetirement: { async waitForSlot() {} },
      completePreviewPresentation: (frames) => frames.forEach((frame) => frame.close()),
      messageQueue: [],
      drainingMessages: false,
      activeQueuedMessage: undefined,
      exclusiveMediaOperation: false,
      worker: { setTimeout },
      ...overrides,
    },
  );
}
function audioProbe(names) {
  const methods = names
    .map((name) => {
      const match = controller.match(new RegExp(`^  private (?:async )?${name}\\([\\s\\S]*?^  }`, "m"));
      assert.ok(match, name);
      return match[0];
    })
    .join("\n");
  return new Function(
    "resolveAudioProcessing",
    "clipHasAudio",
    stripTypeScriptTypes(`class Probe {${methods}}`, { mode: "transform" }) + "\nreturn new Probe();",
  )(resolveAudioProcessing, (clip, assets) => assets.some((asset) => asset.id === clip.assetId && asset.hasAudio));
}

test("current VFR sample returns while next decode is stalled; priming survives first presentation", async () => {
  const next = deferred();
  let reads = 0;
  const first = new Sample(0, 0.1);
  const cursor = new SequentialSampleCursor(() => ({
    next() {
      return ++reads === 1 ? Promise.resolve({ value: first, done: false }) : next.promise;
    },
    return() {
      return Promise.resolve({ done: true });
    },
  }));
  cursor.prime(0);
  await turn();
  const shown = await cursor.sampleAt(0.05);
  assert.equal(shown.timestamp, 0);
  shown.close();
  assert.equal(reads, 2, "one bounded read can remain pending without blocking current coverage");
  cursor.close();
  const late = new Sample(0.1);
  next.resolve({ done: false, value: late });
  await turn();
  assert.equal(first.closed, 1);
  assert.equal(late.closed, 1);
});

test("prefetch stays bounded, handles gaps and releases old-generation samples after seeks", async () => {
  const samples = [];
  let starts = 0;
  const cursor = new SequentialSampleCursor(() => {
    starts++;
    return (async function* () {
      for (const t of [0, 0.03, 0.2, 0.21]) {
        const sample = new Sample(t, 0.01);
        samples.push(sample);
        yield sample;
      }
    })();
  });
  assert.equal((await cursor.sampleAt(0)).timestamp, 0);
  await turn();
  assert.ok(samples.filter((s) => !s.closed).length <= 3);
  const gap = await cursor.sampleAt(0.15);
  assert.equal(gap.timestamp, 0.03);
  gap.close();
  const next = await cursor.sampleAt(0.2);
  assert.equal(next.timestamp, 0.2);
  next.close();
  const back = await cursor.sampleAt(0);
  back.close();
  assert.equal(starts, 2);
  cursor.close();
  await turn();
  assert.ok(samples.every((s) => s.closed === 1));
});

test("a future or invisible video is excluded from the playback decode barrier", async () => {
  const calls = [];
  const clips = [
    { id: "active", assetId: "a", start: 0, offset: 0, speed: 100, visible: true },
    { id: "future", assetId: "b", start: 4, offset: 0, speed: 100, visible: true },
    { id: "hidden", assetId: "c", start: 0, offset: 0, speed: 100, visible: false },
  ];
  const f = functions(["updateVideoSurfaces"], {
    THREE,
    videoSurfaces: new Map(),
    mediaRuntimes: new Map(["a", "b", "c"].map((id) => [id, { videoSink: {}, width: 16, height: 9 }])),
    ensureVideoSurface: () => ({ frame: null }),
    decodeVideoSurfaceSample: async (_surface, runtime) => {
      calls.push(runtime);
      return null;
    },
    removeVideoSurface() {},
    parkTimelineRoot() {},
  });
  await f.updateVideoSurfaces(
    0,
    { activeClips: [clips[0], clips[2]], residentClips: clips, videoIds: new Set() },
    "playback",
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0], f.mediaRuntimes.get("a"));
});

test("asset loading schedules preparation without rendering or changing playback mode", async () => {
  const tasks = [];
  const f = functions(["loadRequestedMediaBufferAsset"], {
    bufferedAssets: new Map(),
    mediaBuffer: { async load() {} },
    assetPreparationLane: {
      enqueue(task) {
        tasks.push(task);
      },
    },
    requestedGeneration: 9,
    playbackActive: true,
  });
  await f.loadRequestedMediaBufferAsset({ assetId: "a", kind: "video", source: {}, file: {} });
  assert.equal(f.playbackActive, true);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].generation, 9);
});

test("client coalescing counts omitted frames and carries request timestamps", () => {
  const messages = [];
  const client = new EngineClient(
    () => {},
    () => {},
  );
  client.port = {
    postMessage(message) {
      messages.push(message);
    },
  };
  const settings = { background: {}, camera: {}, renderer: {}, lights: [] };
  for (const frame of [0, 1, 3]) client.render(frame / 30, false, "playback", 30, settings, "camera");
  client.receive({ data: { type: "render-complete", sequence: 1 } });
  assert.deepEqual(
    messages.map((m) => m.time),
    [0, 0.1],
  );
  assert.equal(messages[1].skippedFrames, 2);
  assert.ok(messages[1].requestedAt > 0);
});

test("paused scrubbing invalidates in-flight decoding and presents only the latest requested time", async () => {
  const gate = deferred(),
    finished = deferred();
  const decoded = [],
    frames = [],
    presented = [],
    sent = [];
  let client;
  const f = previewSeekProbe({
    mediaRuntimes: new Map([
      [
        "asset",
        {
          width: 16,
          height: 9,
          videoSink: {
            async getSample(time) {
              if (time === 1) await gate.promise;
              const sample = Object.assign(new Sample(time), {
                displayWidth: 16,
                displayHeight: 9,
                toVideoFrame() {
                  const frame = new Sample(time);
                  frames.push(frame);
                  return frame;
                },
              });
              decoded.push(sample);
              return sample;
            },
          },
        },
      ],
    ]),
    async handleMessage(message) {
      await f.render(message.time, message.cache, message.mode, message.fps, undefined, message.revision);
      client.receive({ data: { type: "render-complete", sequence: message.sequence } });
      if (message.time === 3) finished.resolve();
    },
  });
  f.graphics.render = () => presented.push(f.videoSurfaces.get("video").timestamp);
  client = new EngineClient(
    () => {},
    () => {},
  );
  client.port = {
    postMessage(message) {
      sent.push(message);
      f.enqueueMessage(message);
    },
  };
  const settings = { background: {}, camera: {}, renderer: {}, lights: [] };
  client.render(1, true, "realtime", 30, settings, "camera");
  await turn();
  client.render(2, true, "realtime", 30, settings, "camera");
  client.render(3, true, "realtime", 30, settings, "camera");
  assert.deepEqual(
    sent.filter((m) => m.type === "render").map((m) => m.time),
    [1],
  );
  assert.equal(f.previewRenderRevision, 3, "intent bypasses the blocked decoder queue");
  await f.render(1, false, "realtime", 30);
  assert.deepEqual(presented, [], "internal redraws cannot publish the obsolete playhead");
  gate.resolve();
  await finished.promise;
  assert.deepEqual(presented, [3]);
  assert.deepEqual(
    decoded.map((sample) => sample.timestamp),
    [1, 3],
  );
  assert.ok(decoded.every((sample) => sample.closed === 1));
  assert.deepEqual(
    frames.map((frame) => frame.timestamp),
    [3],
    "stale samples never reach a texture",
  );
  frames[0].close();
  assert.deepEqual(
    sent.filter((m) => m.type === "render").map((m) => m.time),
    [1, 3],
  );
});

test("playback advances without invalidating every frame and pause/resume invalidate pending presentations", () => {
  const sent = [];
  const client = new EngineClient(
    () => {},
    () => {},
  );
  client.port = { postMessage: (message) => sent.push(message) };
  const settings = { background: {}, camera: {}, renderer: {}, lights: [] };
  client.render(0, false, "playback", 30, settings, "camera");
  client.render(1, false, "playback", 30, settings, "camera");
  assert.equal(sent.filter((m) => m.type === "render-intent").length, 0);
  client.render(1, true, "realtime", 30, settings, "camera");
  client.render(2, false, "playback", 30, settings, "camera");
  client.render(3, false, "playback", 30, settings, "camera");
  assert.deepEqual(
    sent.filter((m) => m.type === "render-intent").map((m) => m.revision),
    [1, 2],
  );
  client.receive({ data: { type: "render-complete", sequence: 1 } });
  assert.equal(sent.at(-1).time, 3);
  assert.equal(sent.at(-1).revision, 2);
});

test("render intents ignore previous projects and cannot supersede a newer revision", () => {
  const f = previewSeekProbe({ projectGeneration: 1, requestedGeneration: 1 });
  f.enqueueMessage({ type: "render-intent", generation: 1, revision: 3 });
  f.enqueueMessage({ type: "render-intent", generation: 0, revision: 99 });
  f.enqueueMessage({ type: "render-intent", generation: 1, revision: 2 });
  assert.equal(f.previewRenderRevision, 3);
  assert.equal(f.messageQueue.length, 0);
});

for (const stage of ["plugin", "GPU"]) {
  test(`a newer seek during ${stage} waiting prevents presentation and capture`, async () => {
    const gate = deferred();
    const f = previewSeekProbe();
    const renders = [],
      captures = [];
    f.ramPreviewEnabled = true;
    f.canvas = {};
    f.graphics.render = () => renders.push("render");
    f.encodePreviewFrame = () => captures.push("capture");
    if (stage === "plugin") f.pluginRuntime.runFrame = () => gate.promise;
    else f.frameRetirement.waitForSlot = () => gate.promise;
    f.enqueueMessage({ type: "render-intent", generation: 0, revision: 1 });
    const pending = f.render(1, true, "realtime", 30, undefined, 1);
    await turn();
    f.enqueueMessage({ type: "render-intent", generation: 0, revision: 2 });
    gate.resolve();
    await pending;
    assert.deepEqual(renders, []);
    assert.deepEqual(captures, []);
  });
}

test("decoded preview lookahead serializes decodes, caps ownership and closes invalidated results", async () => {
  const queue = new DecodedPreviewQueue(3);
  const gate = deferred();
  const first = new Sample(0);
  const late = new Sample(1);
  let active = 0,
    maximum = 0,
    decodes = 0;
  const decode = async (frame, wait = false) => {
    decodes++;
    maximum = Math.max(maximum, ++active);
    if (wait) await gate.promise;
    active--;
    return frame;
  };
  queue.prefetch("0", () => decode(first));
  queue.prefetch("1", () => decode(late, true));
  queue.prefetch("2", async () => null);
  queue.prefetch("3", async () => {
    throw Error("capacity exceeded");
  });
  const shown = await queue.take("0", () => {
    throw Error("duplicate decode");
  });
  assert.equal(shown, first);
  shown.close();
  queue.clear();
  gate.resolve();
  await turn();
  assert.equal(maximum, 1);
  assert.ok(decodes <= 2);
  assert.equal(late.closed, 1);
});

test("cached presentation renders only its completed image and starts bounded lookahead", async () => {
  const rendered = [];
  const surface = { mesh: {}, frame: null, texture: { setFrame() {} } };
  const prefetched = [];
  const f = functions(["renderCachedPreview"], {
    graphics: {
      renderCached(...args) {
        rendered.push(args);
      },
    },
    ramPreviewEnabled: true,
    cache: { get: () => ({}) },
    previewFrameKey: (time) => String(time),
    decodedPreviewQueue: {
      take: async () => new Sample(0),
      prefetch(key) {
        prefetched.push(key);
      },
    },
    decodeCachedFrame() {},
    ensureCachedPreviewSurface: () => surface,
    frameRetirement: { async waitForSlot() {} },
    cachedPreviewScene: {},
    cachedPreviewCamera: {},
    frameTiming: {},
    performance,
    completePreviewPresentation() {},
  });
  assert.equal(await f.renderCachedPreview(0, 30), true);
  assert.equal(rendered.length, 1);
  assert.equal(rendered[0][0], f.cachedPreviewScene);
  assert.equal(prefetched.length, 2);
});

class PresentedFrame extends Sample {
  displayWidth = 717;
  displayHeight = 403;
  clone() {
    assert.equal(this.closed, 0);
    return new PresentedFrame(this.timestamp);
  }
}

test("pause/resume reuses the full-size presented image without a codec round trip", async () => {
  const presented = new PresentedPreviewFrame();
  const original = new PresentedFrame(27.901553);
  presented.replace("paused", 27.901553, original);
  const surface = { mesh: {}, frame: null, texture: { setFrame() {} } };
  const f = functions(["renderCachedPreview"], {
    presentedPreviewFrame: presented,
    graphics: { renderCached() {} },
    ramPreviewEnabled: true,
    cache: {
      get(key) {
        assert.notEqual(key, "paused", "the stopped image must take precedence over a compressed cache entry");
        return null;
      },
    },
    previewFrameKey: (time) => (time === 27.901553 ? "paused" : String(time)),
    decodedPreviewQueue: {
      take() {
        assert.fail("do not decode the already presented image");
      },
      prefetch() {},
    },
    decodeCachedFrame() {},
    ensureCachedPreviewSurface: () => surface,
    frameRetirement: { async waitForSlot() {} },
    cachedPreviewScene: {},
    cachedPreviewCamera: {},
    frameTiming: {},
    performance,
    completePreviewPresentation(frames) {
      frames.forEach((frame) => frame.close());
    },
  });
  assert.equal(await f.renderCachedPreview(27.901553, 30), true);
  assert.notEqual(surface.frame, original, "the surface owns its own GPU-retired clone");
  assert.equal(surface.frame.displayWidth, 717);
  assert.equal(surface.frame.displayHeight, 403);
  const firstPresentation = surface.frame;
  assert.equal(await f.renderCachedPreview(27.901553, 30), true, "an internal redraw also keeps the original image");
  assert.equal(firstPresentation.closed, 1);
  assert.equal(original.closed, 0);
  surface.frame.close();
  presented.clear();
});

test("resume without an exact stopped image renders the scene before consulting compressed cache", async () => {
  const f = previewSeekProbe({ ramPreviewEnabled: true });
  f.renderCachedPreview = () => assert.fail("a stale or rescaled encoded frame must not replace the stopped image");
  let realtime = 0;
  f.renderRealtime = async () => {
    realtime++;
    return { frameMs: 1, videoFramesReady: 0 };
  };
  const result = await f.render(27.901553, false, "playback", 30);
  assert.equal(result.previewSource, "realtime");
  assert.equal(realtime, 1);
});

test("presented snapshots distinguish subframe seeks, revisions and dimensions and stay bounded", () => {
  const presented = new PresentedPreviewFrame(717 * 403 * 4);
  for (const [key, time] of [
    ["revision:717x403", 1.002],
    ["edited:717x403", 1.001],
    ["revision:718x404", 1.001],
  ]) {
    const frame = new PresentedFrame(1.001);
    presented.replace("revision:717x403", 1.001, frame);
    assert.equal(presented.usedBytes, 717 * 403 * 4);
    assert.equal(presented.clone(key, time), undefined);
    assert.equal(frame.closed, 1);
    assert.equal(presented.usedBytes, 0);
  }
  const tooLarge = new PresentedFrame(0);
  tooLarge.displayWidth++;
  presented.replace("oversized", 0, tooLarge);
  assert.equal(tooLarge.closed, 1);
  assert.equal(presented.usedBytes, 0);
});

test("clearing a stopped snapshot does not release a clone before its GPU fence", async () => {
  const presented = new PresentedPreviewFrame();
  const original = new PresentedFrame(0);
  presented.replace("0", 0, original);
  const clone = presented.clone("0", 0);
  const fence = deferred();
  const retirement = new GpuFrameRetirement();
  retirement.retire([clone], fence.promise);
  presented.clear();
  assert.equal(original.closed, 1);
  assert.equal(clone.closed, 0);
  fence.resolve();
  await retirement.drain();
  assert.equal(clone.closed, 1);
});

test("the cache source is captured synchronously with the completed draw before the canvas can change", async () => {
  const f = previewSeekProbe();
  f.canvas = { width: 717, height: 403, pixels: "old" };
  f.VideoFrame = class extends PresentedFrame {
    constructor(source, options) {
      super(options.timestamp);
      this.pixels = source.pixels;
    }
  };
  f.graphics.render = () => {
    f.canvas.pixels = "completed";
  };
  await f.renderRealtime(1, true, [...f.renderTimeline.values()]);
  f.canvas.pixels = "cleared or replaced";
  assert.equal(f.presentedPreviewFrame.get("1", 1).pixels, "completed");
  f.presentedPreviewFrame.clear();
});

test("cached output bypasses tone mapping and restores normal rendering even on failure", () => {
  const core = Object.create(ThreeRendererCore.prototype);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera();
  let calls = 0;
  core.applyPreviewResolution = () => {};
  core.renderer = {
    toneMapping: THREE.ACESFilmicToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    render(renderScene, renderCamera) {
      calls++;
      assert.equal(renderScene, scene);
      assert.equal(renderCamera, camera);
      assert.equal(this.toneMapping, THREE.NoToneMapping, "cached pixels already contain tone mapping");
      assert.equal(this.outputColorSpace, THREE.SRGBColorSpace, "linearized cache samples still need sRGB output");
      if (calls === 2) throw new Error("render failed");
    },
  };
  core.renderCached(scene, camera);
  assert.equal(core.renderer.toneMapping, THREE.ACESFilmicToneMapping);
  assert.throws(() => core.renderCached(scene, camera), /render failed/);
  assert.equal(core.renderer.toneMapping, THREE.ACESFilmicToneMapping);
});

test("pausing during cached decoding closes the obsolete frame without displaying it", async () => {
  const gate = deferred();
  const frame = new Sample(0);
  let current = true;
  const f = functions(["renderCachedPreview"], {
    graphics: {
      renderCached() {
        assert.fail("obsolete cached frame displayed");
      },
    },
    ramPreviewEnabled: true,
    cache: { get: () => ({}) },
    previewFrameKey: () => "0",
    decodedPreviewQueue: { take: () => gate.promise },
    decodeCachedFrame() {},
    ensureCachedPreviewSurface() {
      assert.fail("obsolete frame attached to texture");
    },
    performance,
  });
  const pending = f.renderCachedPreview(0, 30, () => current);
  current = false;
  gate.resolve(frame);
  assert.equal(await pending, false);
  assert.equal(frame.closed, 1);
});

test("GPU frame retirement uses completion fences with bounded in-flight submissions", async () => {
  const retirement = new GpuFrameRetirement(1);
  const fence = deferred();
  const frame = new Sample(0);
  retirement.retire([frame], fence.promise);
  let ready = false;
  const waiting = retirement.waitForSlot().then(() => {
    ready = true;
  });
  await turn();
  assert.equal(ready, false);
  assert.equal(frame.closed, 0);
  fence.resolve();
  await waiting;
  await retirement.drain();
  assert.equal(frame.closed, 1);
});

test("performance history is bounded and reports quantiles and cache rate", () => {
  const metrics = new PreviewPerformance();
  for (let i = 0; i < 240; i++)
    metrics.record({
      frame: i,
      queueMs: 1,
      sceneMs: 2,
      decodeMs: 3,
      pluginMs: 4,
      submitMs: 5,
      totalMs: i,
      cacheHit: i % 2 === 0,
    });
  const stats = metrics.snapshot();
  assert.equal(stats.samples, 120);
  assert.equal(stats.p95Ms, 233);
  assert.equal(stats.cacheHitRate, 0.5);
  assert.equal(stats.decodeMs, 3);
});

test("adaptive quality is opt-in, has a dwell period, and restores native pixels on stop", () => {
  const quality = new AdaptivePreviewQuality();
  for (let i = 0; i < 20; i++) assert.equal(quality.update(false, true, 100, 60, i * 100), 1);
  for (let i = 0; i < 8; i++) quality.update(true, true, 20, 60, 3000 + i);
  assert.equal(quality.scale, 0.875);
  for (let i = 0; i < 20; i++) quality.update(true, true, 20, 60, 3100 + i);
  assert.equal(quality.scale, 0.875);
  assert.equal(quality.update(true, false, 20, 60, 4000), 1);
});

test("blur, grading and mask animation retain material graphs and update uniforms", () => {
  const bindings = new EffectColorBindings();
  const blur = { id: "blur", enabled: true, kind: "blur", params: { radius: 4, amount: 80 } };
  const radius = bindings.resolveScalar(blur, "radius", 4);
  const mask = { id: "mask", enabled: true, shape: "ellipse", x: 30, y: 50, width: 50, height: 50, opacity: 100 };
  const x = bindings.resolveMask(mask, "x", 50);
  const exposure = bindings.resolveGrading({ exposure: 1 }, "exposure");
  const next = { ...blur, params: { radius: 9, amount: 40 } };
  const nextMask = { ...mask, x: 70 };
  assert.deepEqual(shaderEffectStructure([blur]), shaderEffectStructure([next]));
  assert.deepEqual(maskStructure([mask]), maskStructure([nextMask]));
  bindings.update([next], [nextMask], { exposure: 2 });
  assert.equal(radius.value, 9);
  assert.equal(x.value, 70);
  assert.equal(exposure.value, 2);
});

test("post effect numeric edits retain pipeline structure while topology changes invalidate it", () => {
  const settings = {
    camera: { projection: "perspective" },
    renderer: {
      postProcessing: true,
      bloomStrength: 1,
      bloomRadius: 0.1,
      bloomThreshold: 0.6,
      gtaoEnabled: true,
      depthOfFieldEnabled: true,
      fxaa: true,
    },
  };
  const next = structuredClone(settings);
  Object.assign(next.renderer, { bloomStrength: 2, bloomRadius: 0.4, gtaoRadius: 1, depthOfFieldFocusDistance: 20 });
  assert.equal(renderPipelineSettingsSignature(settings), renderPipelineSettingsSignature(next));
  const pipeline = createRenderPipeline(
    { toneMapping: THREE.NoToneMapping, outputColorSpace: THREE.SRGBColorSpace },
    new THREE.Scene(),
    new THREE.PerspectiveCamera(),
    settings,
  );
  const output = pipeline.outputNode;
  pipeline.updateSettings(next);
  assert.equal(pipeline.outputNode, output);
  pipeline.dispose();
  next.renderer.fxaa = false;
  assert.notEqual(renderPipelineSettingsSignature(settings), renderPipelineSettingsSignature(next));
});

test("audio clip boundaries retain unchanged voices and replace only changed clips", () => {
  const p = audioProbe(["stopAudioVoice", "stopAudioPreview", "syncAudioPlayback"]);
  const starts = [],
    stopped = [];
  const a = { id: "a", assetId: "a", start: 0, duration: 10, offset: 0, speed: 100 };
  const b = { ...a, id: "b", assetId: "b", start: 1 };
  Object.assign(p, {
    audioPreviewToken: 0,
    audioVoiceRequests: new Map(),
    audioVoices: new Map(),
    state: {
      playing: true,
      currentTime: 0,
      clips: [a, b],
      assets: [
        { id: "a", hasAudio: true },
        { id: "b", hasAudio: true },
      ],
      settings: { audioChannels: "stereo" },
      playingAudioObjects: 0,
    },
    update(patch) {
      Object.assign(this.state, patch);
    },
    scheduleAudioPreview(clip) {
      starts.push(clip.id);
      this.audioVoices.set(clip.id, {
        sources: new Set([
          {
            stop() {
              stopped.push(clip.id);
            },
          },
        ]),
        nodes: [],
      });
    },
    applyAudioMix() {},
  });
  p.syncAudioPlayback();
  p.state.currentTime = 1;
  p.syncAudioPlayback();
  assert.deepEqual(starts, ["a", "b"]);
  assert.deepEqual(stopped, []);
  p.state.clips = [{ ...a, offset: 2 }, b];
  p.syncAudioPlayback();
  assert.deepEqual(starts, ["a", "b", "a"]);
  assert.deepEqual(stopped, ["a"]);
});

test("reverb impulses share buffers by sample rate and decay", () => {
  const p = audioProbe(["createReverbImpulse"]);
  const buffers = new Map();
  p.reverbImpulses = { get: (key) => buffers.get(key), set: (key, value) => buffers.set(key, value) };
  let allocations = 0;
  const context = {
    sampleRate: 48000,
    createBuffer(channels, count) {
      allocations++;
      const data = Array.from({ length: channels }, () => new Float32Array(count));
      return { numberOfChannels: channels, getChannelData: (i) => data[i] };
    },
  };
  assert.equal(p.createReverbImpulse(context, 0.1), p.createReverbImpulse(context, 0.1));
  assert.equal(allocations, 1);
});

test("late encoding cannot populate edited content and cache keys separate FPS and size", () => {
  const encoders = [],
    entries = new Map();
  class Encoder {
    encodeQueueSize = 0;
    constructor(callbacks) {
      this.callbacks = callbacks;
      encoders.push(this);
    }
    configure() {}
    close() {}
    encode(frame) {
      this.timestamp = frame.timestamp;
    }
    output() {
      this.callbacks.output({
        timestamp: this.timestamp,
        byteLength: 1,
        copyTo(bytes) {
          bytes[0] = 7;
        },
      });
    }
  }
  class Frame {
    constructor(_source, options) {
      this.timestamp = options.timestamp;
    }
    close() {}
  }
  const f = functions(["previewFrameKey", "invalidatePreviewCache", "setupEncoder", "encodePreviewFrame"], {
    projectGeneration: 1,
    encoderSession: 0,
    previewContentRevision: 0,
    previewEncodeSequence: 0,
    encoderSize: "",
    previewEncodeTickets: new Map(),
    decodedPreviewQueue: { clear() {} },
    cache: {
      get: (key) => entries.get(key),
      set: (key, value) => entries.set(key, value),
      clear: () => entries.clear(),
    },
    ramPreviewEnabled: true,
    worker: { VideoEncoder: true },
    VideoEncoder: Encoder,
    VideoFrame: Frame,
    canvas: { width: 640, height: 360 },
    previewFps: 30,
    encoder: null,
    cacheStatus() {},
  });
  f.setupEncoder();
  const snapshot = { displayWidth: 640, displayHeight: 360 };
  assert.equal(f.encodePreviewFrame(snapshot, 0, 30), true);
  assert.equal(f.encodePreviewFrame(snapshot, 0, 30), false, "deduplicate a pending capture");
  f.invalidatePreviewCache();
  encoders[0].output();
  assert.equal(entries.size, 0);
  assert.equal(f.encodePreviewFrame(snapshot, 0, 30), true);
  encoders[0].output();
  assert.equal(entries.size, 1);
  const key = f.previewFrameKey(0, 30);
  assert.notEqual(key, f.previewFrameKey(0, 60));
  f.canvas.width = 1280;
  assert.notEqual(key, f.previewFrameKey(0, 30));
});

test("playback captures a completed frame only when spare budget is available", async () => {
  let encodes = 0;
  const f = functions(["render"], {
    projectGeneration: 0,
    requestedGeneration: 0,
    previewRenderRevision: 0,
    appliedPreviewRenderRevision: 0,
    previewFocusClipId: undefined,
    renderTimeline: new Map(),
    currentRenderTimeline: () => [],
    lastTimelineTime: 0,
    previewFps: 30,
    playbackActive: false,
    videoSurfaces: new Map(),
    graphics: { setObjectPreviewActive() {}, setPerformanceScale() {} },
    adaptivePreviewQuality: { update: () => 1 },
    latestGpuMs: undefined,
    frameTimingLastSubmitMs: 1,
    lastPreviewCaptureMs: 0,
    performance,
    previewView: "camera",
    ramPreviewEnabled: true,
    pluginRuntime: { hasFrameHooks: false },
    renderCachedPreview: async () => false,
    sceneSettings: { renderer: {} },
    renderRealtime: async (time) => {
      const frame = Object.assign(new Sample(time), { displayWidth: 640, displayHeight: 360 });
      f.presentedPreviewFrame.replace(String(time), time, frame);
      return { frameMs: 1, videoFramesReady: 0 };
    },
    frameTiming: { submitMs: 1, decodeMs: 1 },
    transformHandleClipId: "selected",
    transformHandles: null,
    cameraHandles: null,
    textCaretState: undefined,
    canvas: {},
    encodePreviewFrame() {
      encodes++;
    },
  });
  await f.render(0, false, "playback", 30);
  assert.equal(encodes, 1);
  f.frameTiming.decodeMs = 40;
  await f.render(1 / 30, false, "playback", 30);
  assert.equal(encodes, 1);
  f.frameTiming.decodeMs = 1;
  f.pluginRuntime.hasFrameHooks = true;
  await f.render(2 / 30, false, "playback", 30);
  assert.equal(encodes, 1, "frame hooks retain realtime execution");
});

test("zero reverb skips convolution and impulse generation", async () => {
  const match = controller.match(/^  private async scheduleAudioPreview\([\s\S]*?^  }/m);
  const source = stripTypeScriptTypes(`class Probe {${match[0]}}`, { mode: "transform" });
  let convolvers = 0;
  const node = () => ({
    connect() {
      return node();
    },
    disconnect() {},
    knee: { value: 0 },
    frequency: { value: 0 },
    Q: { value: 0 },
  });
  const context = {
    currentTime: 0,
    async resume() {},
    createGain: node,
    createBiquadFilter: node,
    createDynamicsCompressor: node,
    createDelay: node,
    createStereoPanner: node,
    createConvolver() {
      convolvers++;
      return node();
    },
  };
  const Probe = new Function("resolveAudioProcessing", "evaluateClipNumber", source + "\nreturn Probe;")(
    resolveAudioProcessing,
    (_clip, _key, _time, fallback) => fallback,
  );
  const p = new Probe();
  const clip = { id: "a", assetId: "a", start: 0, duration: 0.1, offset: 0 };
  Object.assign(p, {
    audioContext: context,
    audioVoiceRequests: new Map([["a", {}]]),
    audioPreviewToken: 0,
    audioVoices: new Map(),
    state: { playing: true, currentTime: 0, settings: { audioChannels: "stereo" } },
    applyAudioMix() {},
    engine: { decodeAudioPreview: async () => [] },
    createReverbImpulse() {
      throw Error("unnecessary impulse");
    },
  });
  await p.scheduleAudioPreview(clip, 0);
  assert.equal(convolvers, 0);
  assert.equal(p.audioVoices.size, 1);
});

test("decoded frame memory is bounded independently of compressed cache size", async () => {
  const queue = new DecodedPreviewQueue(3, () => 8, 16);
  const frames = [new Sample(0), new Sample(1), new Sample(2)];
  frames.forEach((frame, i) => queue.prefetch(String(i), async () => frame));
  await turn();
  assert.equal(queue.usedBytes, 16);
  assert.equal(frames[0].closed, 1);
  queue.clear();
  assert.equal(queue.usedBytes, 0);
  assert.ok(frames.every((frame) => frame.closed === 1));
});

test("prepared media is published at a frame boundary and stale instances cannot return", async () => {
  const runtime = { duration: 1, width: 16, height: 9, codec: "avc", hasAudio: false };
  const publications = [];
  let resident = runtime;
  const f = functions(["hydrateMedia"], {
    publishAssetNow: (fn) => fn(),
    disposeMediaRuntime() {},
    mediaBuffer: { instantiate: async () => runtime, getInstance: () => resident, open: () => ({ profile: {} }) },
    mediaRuntimes: new Map(),
  });
  await f.hydrateMedia("asset", (publish) => publications.push(publish));
  assert.equal(f.mediaRuntimes.size, 0);
  publications[0]();
  assert.equal(f.mediaRuntimes.get("asset"), runtime);
  f.mediaRuntimes.clear();
  resident = undefined;
  publications[0]();
  assert.equal(f.mediaRuntimes.size, 0);
});

test("audio can share a prepared input before its scene publication", async () => {
  const sink = { async *samples() {} };
  let preparations = 0,
    releases = 0;
  const events = [];
  const f = functions(["decodeAudioPreview"], {
    requestedGeneration: 2,
    pendingAssetPublications: new Map(),
    mediaBuffer: {
      retain: () => () => {
        releases++;
        return false;
      },
      getInstance: () => ({ audioSink: sink }),
    },
    mediaRuntimes: new Map(),
    bufferedAssets: new Map([["asset", { kind: "media" }]]),
    async hydrateMedia() {
      preparations++;
    },
    send(event) {
      events.push(event);
    },
  });
  await f.decodeAudioPreview({ assetId: "asset", requestId: "audio", startTime: 0, endTime: 0.5 });
  assert.equal(preparations, 1);
  assert.equal(releases, 1);
  assert.equal(events[0].type, "audio-preview-data");
});
