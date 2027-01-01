import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import CanvasTarget from "three/src/renderers/common/CanvasTarget.js";
import { Vector2 } from "three";

const resolutionSource = stripTypeScriptTypes(
  await readFile(new URL("../core/protocol/preview-resolution.ts", import.meta.url), "utf8"),
  { mode: "transform" },
);
const { nativePreviewPixelRatio, nativePreviewViewport } = await import(
  `data:text/javascript;base64,${Buffer.from(resolutionSource).toString("base64")}`
);
const viewportSource = stripTypeScriptTypes(
  await readFile(new URL("../core/interface/preview-viewport.ts", import.meta.url), "utf8"),
  { mode: "transform" },
)
  .replace(/^import .*;\n/gm, "")
  .replace(/^export /gm, "");

function physicalSize(viewport) {
  // Exercise Three.js's real canvas sizing, including its final floor().
  const target = new CanvasTarget({ width: 1, height: 1 });
  target.setDrawingBufferSize(viewport.width, viewport.height, viewport.dpr);
  return target.getDrawingBufferSize(new Vector2()).toArray();
}

test("fractional CSS dimensions are rounded in physical pixels without truncation or a second DPR multiplication", () => {
  for (const dpr of [0.8, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.625, 3.5]) {
    for (const width of [641.333, 801.2, 1024.875]) {
      const height = (width * 9) / 16;
      assert.deepEqual(physicalSize(nativePreviewViewport(width, height, dpr)), [
        Math.round(width * dpr),
        Math.round(height * dpr),
      ]);
    }
    for (let width = 1; width < 4096; width += 13) {
      assert.deepEqual(physicalSize(nativePreviewViewport(800, 450, dpr, { width, height: 563 })), [width, 563]);
    }
  }
  assert.deepEqual(physicalSize(nativePreviewViewport(NaN, 0, NaN)), [1, 1]);
  assert.deepEqual(physicalSize(nativePreviewViewport(800, 450, 2, { width: NaN, height: 0 })), [1600, 900]);
});

test("worker resize preserves measured fractional dimensions through Three.js canvas sizing", async () => {
  const worker = await readFile(new URL("../core/engine/media.worker.ts", import.meta.url), "utf8");
  const match = worker.match(/^async function handleMessage\([\s\S]*?^}/m);
  assert.ok(match);
  const target = new CanvasTarget({ width: 1, height: 1 });
  const errors = [];
  const graphics = {
    resize(width, height, dpr) {
      target.setPixelRatio(dpr);
      target.setSize(width, height, false);
    },
  };
  const code = stripTypeScriptTypes(match[0], { mode: "transform" });
  const handleMessage = new Function(
    "graphics",
    "encoder",
    "setupEncoder",
    "cache",
    "cacheStatus",
    "render",
    "send",
    "invalidatePreviewCache",
    "playbackActive",
    `let width, height, dpr, lastTimelineTime = 0, previewFps = 30; ${code}\nreturn handleMessage;`,
  )(
    graphics,
    null,
    () => {},
    { clear() {} },
    () => {},
    async () => {},
    (event) => errors.push(event),
    () => {},
    false,
  );
  const viewport = nativePreviewViewport(801.2, 450.6, 1.25, { width: 1001, height: 564 });
  await handleMessage({ type: "resize", ...viewport });
  assert.deepEqual(errors, []);
  assert.deepEqual(target.getDrawingBufferSize(new Vector2()).toArray(), [1001, 564]);
});

function observerFixture({ unsupported = false } = {}) {
  const observers = [],
    queries = [];
  let changes = 0;
  const rect = { width: 801.2, height: 450.6 };
  const element = { getBoundingClientRect: () => rect };
  const window = {
    devicePixelRatio: 1.25,
    matchMedia(query) {
      const listeners = new Set();
      const result = {
        query,
        listeners,
        addEventListener(_event, listener) {
          listeners.add(listener);
        },
        removeEventListener(_event, listener) {
          listeners.delete(listener);
        },
      };
      queries.push(result);
      return result;
    },
  };
  class ResizeObserver {
    disconnected = false;
    attempts = [];
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe(_element, options) {
      this.attempts.push(options);
      if (unsupported && options) throw new TypeError("unsupported box");
    }
    disconnect() {
      this.disconnected = true;
    }
    notify(pixels) {
      this.callback([
        {
          target: element,
          contentRect: { ...rect },
          devicePixelContentBoxSize: pixels ? [{ inlineSize: pixels[0], blockSize: pixels[1] }] : [],
        },
      ]);
    }
  }
  const observePreviewViewport = new Function(
    "nativePreviewPixelRatio",
    "nativePreviewViewport",
    "ResizeObserver",
    `${viewportSource}\nreturn observePreviewViewport;`,
  )(nativePreviewPixelRatio, nativePreviewViewport, ResizeObserver);
  const viewport = observePreviewViewport(element, window, () => {
    changes++;
  });
  return { viewport, observers, queries, rect, window, changes: () => changes };
}

test("viewport observation uses exact browser pixel snapping, updates for pixel-only changes and rejects stale measurements", () => {
  const f = observerFixture();
  assert.deepEqual(f.observers[0].attempts, [{ box: "device-pixel-content-box" }]);
  assert.deepEqual(physicalSize(f.viewport.measure()), [1002, 563]);
  f.observers[0].notify([1001, 564]);
  assert.deepEqual(physicalSize(f.viewport.measure()), [1001, 564]);
  f.observers[0].notify([1002, 564]);
  assert.equal(f.changes(), 2);
  assert.deepEqual(physicalSize(f.viewport.measure()), [1002, 564]);
  f.rect.width = 900.8;
  assert.deepEqual(physicalSize(f.viewport.measure()), [1126, 563]);
  f.observers[0].notify([1126, 564]);
  f.window.devicePixelRatio = 2;
  [...f.queries[0].listeners][0]();
  assert.equal(f.queries[0].listeners.size, 0);
  assert.equal(f.queries[1].query, "(resolution: 2dppx)");
  assert.deepEqual(physicalSize(f.viewport.measure()), [1802, 901]);
  f.observers[0].notify([1801, 902]);
  assert.deepEqual(physicalSize(f.viewport.measure()), [1801, 902]);
  f.viewport.disconnect();
  assert.equal(f.observers[0].disconnected, true);
  assert.equal(f.queries[1].listeners.size, 0);
});

test("viewport observation falls back to CSS dimensions times DPR when device pixel boxes are unavailable", () => {
  const f = observerFixture({ unsupported: true });
  assert.deepEqual(f.observers[0].attempts, [{ box: "device-pixel-content-box" }, undefined]);
  f.observers[0].notify();
  assert.deepEqual(physicalSize(f.viewport.measure()), [1002, 563]);
  f.viewport.disconnect();
});
