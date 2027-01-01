import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { Quality } from "mediabunny";

const workerSource = await readFile(new URL("../core/engine/media.worker.ts", import.meta.url), "utf8");
const cursorSource = await readFile(new URL("../core/engine/sequential-sample-cursor.ts", import.meta.url), "utf8");
const { SequentialSampleCursor } = await import(
  `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(cursorSource, { mode: "transform" })).toString("base64")}`
);

// Execute the worker's actual decoding and export loop in Node. Only the GPU,
// codecs and surrounding editor state are replaced; no browser is launched.
function workerFunctions(names, bindings) {
  const source = names
    .map((name) => {
      const match = workerSource.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, "m"));
      assert.ok(match, `worker function ${name} exists`);
      return match[0];
    })
    .join("\n");
  return new Function(
    ...Object.keys(bindings),
    `${stripTypeScriptTypes(source, { mode: "transform" })}\nreturn { ${names.join(", ")} };`,
  )(...Object.values(bindings));
}

function fixture({
  duration = 2.2,
  fps = 60,
  decodeFailure = false,
  encodeFailure = false,
  cancel = false,
  audioMode,
} = {}) {
  const samples = [],
    frames = [],
    captures = [],
    events = [],
    decoderStarts = [];
  // Variable-rate source with a capture gap, repeated output frames and a GOP
  // boundary. Durations deliberately do not cover the whole capture gap.
  const timestamps = Array.from({ length: 67 }, (_, i) => Math.round((i / 30) * 1000) / 1000).filter(
    (t) => t < 0.3 || t >= 0.467,
  );
  let randomSeeks = 0,
    previewCursorClosed = false,
    target,
    metadata,
    config,
    canvas,
    audioConfig,
    abortAudio;
  const canceledExports = new Set();
  const clip = { id: "clip", assetId: "asset", start: 0, offset: 0, speed: 100, visible: true };
  const surface = {
    assetId: "asset",
    mesh: {},
    frame: null,
    timestamp: -Infinity,
    requestedTime: -Infinity,
    texture: {
      setFrame(frame) {
        surface.texture.frame = frame;
      },
    },
    playbackCursor: {
      close() {
        previewCursorClosed = true;
      },
    },
  };
  class Sample {
    constructor(timestamp, cloned = false) {
      this.timestamp = timestamp;
      this.cloned = cloned;
      this.closed = false;
      samples.push(this);
    }
    get displayWidth() {
      return 16;
    }
    get displayHeight() {
      return 9;
    }
    clone() {
      assert.equal(this.closed, false);
      return new Sample(this.timestamp, true);
    }
    close() {
      assert.equal(this.closed, false, "a decoded sample must close exactly once");
      this.closed = true;
    }
    toVideoFrame() {
      assert.equal(this.closed, false);
      const frame = {
        timestamp: this.timestamp,
        displayWidth: 16,
        displayHeight: 9,
        closed: false,
        close() {
          assert.equal(this.closed, false);
          this.closed = true;
        },
      };
      frames.push(frame);
      return frame;
    }
  }
  const runtime = {
    width: 16,
    height: 9,
    videoSink: {
      async getSample(time) {
        randomSeeks++;
        return new Sample(timestamps.findLast((t) => t <= time) ?? 0);
      },
      async *samples(time) {
        decoderStarts.push(time);
        const first = Math.max(
          0,
          timestamps.findLastIndex((t) => t <= time),
        );
        for (const timestamp of timestamps.slice(first)) {
          if (decodeFailure && timestamp >= 0.1) throw new Error("decoder failed");
          yield new Sample(timestamp);
        }
      },
    },
  };
  class Camera {
    userData = { projection: "orthographic" };
  }
  class Renderer {
    setPixelRatio() {}
    setSize() {}
    async init() {}
    async compileAsync() {}
    async dispose() {}
    render() {
      canvas.presentedFrame = surface.frame;
    }
  }
  class Output {
    state = "pending";
    constructor(options) {
      target = options.target;
    }
    addVideoTrack(_source, options) {
      metadata = options;
    }
    async start() {
      this.state = "started";
    }
    async finalize() {
      this.state = "finalized";
      target.buffer = new ArrayBuffer(1);
    }
    addAudioTrack() {}
    async cancel() {
      this.state = "canceled";
      events.push({ type: "output-canceled" });
      abortAudio?.(new Error("output canceled"));
    }
  }
  class CanvasSource {
    constructor(_canvas, options) {
      config = options;
    }
    async add(time, duration, options) {
      // Capture can finish asynchronously under encoder backpressure. Old
      // decoded frames must remain alive until this operation completes.
      await Promise.resolve();
      assert.ok(frames.every((frame) => frame.closed || frame === surface.frame || frame === canvas.previousFrame));
      if (canvas.previousFrame) assert.equal(canvas.previousFrame.closed, false, "retired frame closed before capture");
      assert.equal(canvas.presentedFrame.closed, false);
      assert.ok(
        samples.some((sample) => sample.cloned && !sample.closed),
        "sample closed before encoder acceptance",
      );
      if (encodeFailure) throw new Error("encoder failed");
      captures.push({ time, duration, timestamp: canvas.presentedFrame.timestamp, ...options });
      canvas.previousFrame = null;
    }
    close() {}
  }
  const videoSurfaces = new Map([[clip.id, surface]]);
  const frameIndex = { activeClips: [clip], residentClips: [clip], videoIds: new Set([clip.id]) };
  const settings = { camera: { projection: "orthographic" }, renderer: { postProcessing: false } };
  const bindings = {
    enableExternalVideoTextures() {},
    THREE: {
      WebGPURenderer: Renderer,
      PerspectiveCamera: class {},
      SRGBColorSpace: "srgb",
      MathUtils: { clamp: (v, min, max) => Math.max(min, Math.min(max, v)) },
    },
    SequentialSampleCursor,
    videoSurfaces,
    mediaRuntimes: new Map([[clip.assetId, runtime]]),
    reportedVideoClips: new Set(),
    canceledExports,
    OffscreenCanvas: class {
      constructor() {
        canvas = this;
      }
    },
    exportVideoTime: 0,
    fullResolutionImages: false,
    exportAssetSignature: "",
    exportWriteBridge: undefined,
    async prepareExportAssets() {},
    setEffectResolutionLimit() {},
    createExportTarget: () => ({}),
    exportMediaFiles: new Map(),
    Output,
    CanvasSource,
    Quality,
    WebMOutputFormat: class {},
    AudioSampleSource: class {
      constructor(options) {
        audioConfig = options;
      }
    },
    async encodeExportAudio() {
      if (audioMode === "reject") throw new Error("audio failed");
      await new Promise((_resolve, reject) => {
        abortAudio = reject;
      });
    },
    graphics: {
      scene: {},
      applySettings() {},
      createCameraForSize: () => new Camera(),
      renderCamera(_renderer, _camera, render) {
        canvas.previousFrame = frames.findLast((frame) => !frame.closed && frame !== surface.frame);
        render();
      },
    },
    ensureVideoSurface: () => surface,
    removeVideoSurface() {},
    parkTimelineRoot() {},
    applyVisualTransform() {},
    applyTextureCrop() {},
    evaluateSceneSettingsAtTime: () => settings,
    applyExportFrameSettings() {},
    renderPipelineSettingsSignature: () => "",
    exportHasAudio: () => Boolean(audioMode),
    evaluateClipsAtTime: () => [clip],
    createRenderFrameIndex: () => frameIndex,
    async updateTimelineSceneObjects() {},
    updateImageSurfaces() {},
    updateModelSurfaces() {},
    updateParticleSurfaces() {},
    applyTimelineHierarchy() {},
    pluginRuntime: { async runFrame() {} },
    send(event) {
      events.push(event);
      if (cancel && event.type === "export-progress") canceledExports.add("export");
    },
    sceneSettings: settings,
    async render() {},
    lastTimelineTime: 0,
    previewFps: 30,
  };
  const functions = workerFunctions(
    ["decodeVideoSurfaceSample", "closeVideoSampleCursors", "updateVideoSurfaces", "exportVideo"],
    bindings,
  );
  const message = {
    requestId: "export",
    duration,
    sceneSettings: settings,
    clips: [clip],
    settings: {
      width: 16,
      height: 10,
      fps,
      startTime: 0,
      format: "webm",
      videoCodec: "av1",
      bitrate: 1_000_000,
      audioCodec: audioMode ? "opus" : "none",
      audioBitrate: 128_000,
    },
  };
  return {
    ...functions,
    message,
    timestamps,
    captures,
    events,
    decoderStarts,
    samples,
    frames,
    surface,
    state: () => ({ randomSeeks, previewCursorClosed, metadata, config, audioConfig }),
  };
}

for (const fps of [30, 60])
  test(`${fps}fps export decodes a VFR source once and preserves timestamp order across a GOP`, async () => {
    const f = fixture({ fps });
    await f.exportVideo(f.message);
    assert.equal(f.captures.length, Math.ceil(f.message.duration * fps));
    for (const capture of f.captures) {
      assert.equal(
        capture.timestamp,
        f.timestamps.findLast((t) => t - capture.time <= 1e-10),
      );
      assert.equal(capture.duration, 1 / fps);
    }
    assert.deepEqual(f.decoderStarts, [0]);
    assert.equal(f.state().randomSeeks, 0);
    assert.equal(f.state().previewCursorClosed, true);
    assert.equal(f.state().metadata.frameRate, fps);
    assert.equal(f.state().config.latencyMode, "quality");
    assert.ok(f.state().config.quality instanceof Quality);
    assert.deepEqual(f.state().config.quality, new Quality({ bitrate: f.message.settings.bitrate }));
    assert.ok(f.samples.every((sample) => sample.closed));
    assert.equal(f.surface.playbackCursor, undefined);
    assert.ok(f.events.some((event) => event.type === "export-complete"));
    assert.deepEqual(
      f.captures.filter((frame) => frame.keyFrame).map((frame) => frame.time),
      [0, 2],
    );
  });

for (const failure of ["decodeFailure", "encodeFailure"])
  test(`export reports ${failure} and releases decoder samples`, async () => {
    const f = fixture({ [failure]: true });
    await assert.rejects(f.exportVideo(f.message), /(?:decoder|encoder) failed/);
    assert.ok(f.samples.every((sample) => sample.closed));
    assert.equal(f.surface.playbackCursor, undefined);
    assert.ok(f.frames.every((frame) => frame === f.surface.frame || frame.closed));
    assert.ok(f.events.some((event) => event.type === "output-canceled"));
    assert.ok(!f.events.some((event) => event.type === "export-complete"));
  });

test("canceling export releases its decoder before resuming preview", async () => {
  const f = fixture({ cancel: true });
  await f.exportVideo(f.message);
  assert.equal(f.captures.length, 1);
  assert.ok(f.samples.every((sample) => sample.closed));
  assert.equal(f.surface.playbackCursor, undefined);
  assert.ok(f.events.some((event) => event.type === "export-canceled"));
  assert.ok(!f.events.some((event) => event.type === "export-complete"));
});

test("video failure cancels output before waiting on audio backpressure", { timeout: 1000 }, async () => {
  const f = fixture({ encodeFailure: true, audioMode: "block" });
  await assert.rejects(f.exportVideo(f.message), /encoder failed/);
  assert.ok(f.samples.every((sample) => sample.closed));
  assert.ok(f.events.some((event) => event.type === "output-canceled"));
});

test("audio encoding failure fails export and uses Mediabunny Quality", async () => {
  const f = fixture({ audioMode: "reject", duration: 0.1 });
  await assert.rejects(f.exportVideo(f.message), /audio failed/);
  assert.deepEqual(f.state().audioConfig.quality, new Quality({ bitrate: 128_000 }));
  assert.ok(f.samples.every((sample) => sample.closed));
  assert.ok(!f.events.some((event) => event.type === "export-complete"));
});
