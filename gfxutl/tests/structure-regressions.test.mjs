import assert from "node:assert/strict";
import { after, test } from "node:test";
import { IDBFactory } from "fake-indexeddb";
import { createStore, get } from "idb-keyval";
import { createModuleLoader } from "./helpers/module-loader.mjs";

const loader = await createModuleLoader();
after(() => loader.close());
const { writeIndexedRecord, writeAutosave } = await loader.import("/core/persistence/atomic-records.ts");
const { createProjectDocument, parseProjectDocument, decodeProjectDocument } = await loader.import(
  "/core/project/project-document.ts",
);
const { createInitialEditorState } = await loader.import("/core/interface/editor-state.ts");
const { playbackSpeed, clipSourceTime, splitSourceOffsets } = await loader.import("/core/domain/clip-source-time.ts");
const { interpolateKeyframeTrack } = await loader.import("/core/domain/keyframe-interpolation.ts");
const originalIndexedDB = globalThis.indexedDB;
globalThis.indexedDB = new IDBFactory();
after(() => {
  globalThis.indexedDB = originalIndexedDB;
});
const database = () => createStore(`gfxutl-${crypto.randomUUID()}`, "records");
const document = () => {
  const state = createInitialEditorState();
  return createProjectDocument({ ...state, name: state.projectName });
};

// These operations run in real IndexedDB transactions supplied by the Node implementation.
test("concurrent record saves retain every discovery index entry", async () => {
  const store = database();
  await Promise.all(
    Array.from({ length: 50 }, (_, id) =>
      writeIndexedRecord("index", `record:${id}`, String(id), { id }, false, store),
    ),
  );
  assert.equal((await get("index", store)).length, 50);
  for (let id = 0; id < 50; id++) assert.deepEqual(await get(`record:${id}`, store), { id });
});
test("concurrent insertion and deletion cannot resurrect or lose unrelated records", async () => {
  const store = database();
  await writeIndexedRecord("index", "record:a", "a", { id: "a" }, false, store);
  await Promise.all([
    writeIndexedRecord("index", "record:a", "a", undefined, true, store),
    writeIndexedRecord("index", "record:b", "b", { id: "b" }, false, store),
  ]);
  assert.deepEqual(await get("index", store), ["b"]);
  assert.equal(await get("record:a", store), undefined);
});
test("a failed record write rolls back its discovery index", async () => {
  const store = database();
  await assert.rejects(writeIndexedRecord("index", "bad", "bad", () => {}, false, store));
  assert.equal(await get("index", store), undefined);
  assert.equal(await get("bad", store), undefined);
});
test("concurrent autosaves keep a bounded, consistent recovery history", async () => {
  const store = database();
  await Promise.all(
    Array.from({ length: 20 }, (_, value) =>
      writeAutosave("document", "history", { savedAt: String(value), value }, store),
    ),
  );
  const current = await get("document", store),
    history = await get("history", store);
  assert.equal(history.length, 10);
  assert.deepEqual(history[0], current);
  assert.equal(new Set(history.map((item) => item.value)).size, 10);
  await writeAutosave("document", "history", { ...current, savedAt: "later" }, store);
  assert.equal((await get("history", store)).length, 10);
  assert.equal((await get("history", store))[0].savedAt, current.savedAt);
});
test("all supported speed boundaries map the same source time for picture and sound", () => {
  for (const speed of [1, 10, 25, 100, 400, 800, 1000]) {
    const clip = { start: 2, duration: 10, offset: 3, speed };
    assert.equal(clipSourceTime(clip, 4), 3 + (2 * speed) / 100);
    assert.equal(splitSourceOffsets(clip, 2).right, clipSourceTime(clip, 4));
  }
  assert.equal(playbackSpeed(NaN), 1);
  assert.equal(playbackSpeed(0), 0.01);
  assert.equal(playbackSpeed(2000), 10);
});
test("keyframe interpolation clamps boundaries and treats exact keys consistently", () => {
  const keys = [
    { time: 1, value: 10, interpolation: "linear" },
    { time: 3, value: 30, interpolation: "linear" },
  ];
  assert.equal(interpolateKeyframeTrack(keys, 0), 10);
  assert.equal(interpolateKeyframeTrack(keys, 2), 20);
  assert.equal(interpolateKeyframeTrack(keys, 3), 30);
  assert.equal(interpolateKeyframeTrack(keys, 5), 30);
});
for (const [name, mutate] of [
  [
    "unknown clip kinds",
    (doc) => {
      doc.clips = [{ id: "clip", kind: "unsupported", start: 0, duration: 1, offset: 0, y: 0 }];
    },
  ],
  [
    "duplicate clip IDs",
    (doc) => {
      const clip = { id: "same", kind: "title", start: 0, duration: 1, offset: 0, y: 0 };
      doc.clips = [clip, { ...clip }];
    },
  ],
  [
    "invalid source references",
    (doc) => {
      doc.clips = [{ id: "clip", assetId: "missing", kind: "video", start: 0, duration: 1, offset: 0, y: 0 }];
    },
  ],
  [
    "invalid nested camera values",
    (doc) => {
      doc.background.scene.camera.position = [0, "wrong", 0];
    },
  ],
  [
    "scene graph cycles",
    (doc) => {
      doc.clips = ["a", "b"].map((id, index) => ({
        id,
        parentId: index ? "a" : "b",
        kind: "title",
        start: 0,
        duration: 1,
        offset: 0,
        y: 0,
      }));
    },
  ],
])
  test(`file import and autosave decoding both reject ${name}`, () => {
    const doc = document();
    mutate(doc);
    assert.throws(() => parseProjectDocument(JSON.stringify(doc)), /破損/);
    assert.throws(() => decodeProjectDocument(doc), /破損/);
  });
test("supported legacy versions migrate to complete current settings", () => {
  for (const version of [2, 3, 4]) {
    const doc = document();
    doc.version = version;
    doc.settings = {};
    const restored = decodeProjectDocument(doc);
    assert.equal(restored.version, 4);
    assert.equal(restored.settings.ramPreviewEnabled, true);
    assert.equal(restored.settings.audioChannels, "stereo");
  }
});

test("Worker sessions own their state and install network restrictions only on their injected global", async () => {
  const { createWorkerSession } = await loader.import("/core/engine/worker-session.ts");
  const fetchBefore = globalThis.fetch;
  const makeScope = () => ({ setTimeout, clearTimeout, onmessage: null });
  const scope = makeScope(),
    otherScope = makeScope();
  const session = createWorkerSession(scope),
    other = createWorkerSession(otherScope);
  session.start();
  session.start();
  other.start();
  assert.equal(globalThis.fetch, fetchBefore);
  assert.equal(typeof scope.onmessage, "function");
  assert.notEqual(scope.onmessage, otherScope.onmessage);
  await assert.rejects(scope.fetch("https://example.invalid/"), /fetch/);
  await session.dispose();
  await session.dispose();
  await other.dispose();
  assert.throws(() => session.start(), /disposed/);
  assert.equal(scope.onmessage, null);
  assert.equal(otherScope.onmessage, null);
});

test("project DTOs omit file handles, connection status and plugin runtime diagnostics", () => {
  const state = createInitialEditorState();
  const source = {
    ...state,
    name: "Saved",
    assets: [
      {
        id: "asset",
        name: "clip.mp4",
        kind: "video",
        duration: 1,
        size: 1,
        color: "#ffffff",
        handle: {},
        initHandle: {},
        fileStatus: "ready",
      },
    ],
    plugins: [
      {
        id: "plugin",
        name: "Plugin",
        entry: "index.js",
        status: "error",
        error: "old runtime",
        moduleCount: 99,
        bundleBytes: 123,
      },
    ],
  };
  const saved = createProjectDocument(source);
  for (const key of ["handle", "initHandle", "fileStatus"]) assert.equal(Object.hasOwn(saved.assets[0], key), false);
  for (const key of ["status", "error", "moduleCount", "bundleBytes"])
    assert.equal(Object.hasOwn(saved.plugins[0], key), false);
  assert.deepEqual(decodeProjectDocument(saved).plugins, saved.plugins);
});

test("native Worker image creation keeps its receiver through injected operation objects", async () => {
  const { bindWorkerImageBitmap } = await loader.import("/core/engine/worker-platform.ts");
  const scope = {
    createImageBitmap(source, options) {
      assert.equal(this, scope);
      return Promise.resolve({ source, options });
    },
  };
  const operations = { createImageBitmap: bindWorkerImageBitmap(scope) };
  assert.deepEqual(await operations.createImageBitmap("source", { imageOrientation: "flipY" }), {
    source: "source",
    options: { imageOrientation: "flipY" },
  });
});
