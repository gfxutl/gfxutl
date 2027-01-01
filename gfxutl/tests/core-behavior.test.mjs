import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import * as THREE from "three";

async function importTypeScript(path) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  let outputText = stripTypeScriptTypes(source, { mode: "transform" });
  for (const match of [...outputText.matchAll(/from "(\.[^"]+)"/g)]) {
    const dependency = new URL(`${match[1]}.ts`, new URL(path, import.meta.url));
    const compiled = stripTypeScriptTypes(await readFile(dependency, "utf8"), { mode: "transform" });
    outputText = outputText.replace(
      match[0],
      `from "data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}"`,
    );
  }
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
}

async function importThreeTransformHandles() {
  const source = await readFile(new URL("../core/engine/three-transform-handles.ts", import.meta.url), "utf8");
  const outputText = stripTypeScriptTypes(source, { mode: "transform" })
    .replace('import * as THREE from "three/webgpu";', "const THREE = globalThis.__gfxutlThreeTest;")
    .replace('import { TRANSFORM_HANDLES_LAYER } from "./editor-layers";', "const TRANSFORM_HANDLES_LAYER = 30;");
  globalThis.__gfxutlThreeTest = THREE;
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
}

test("playback video decoding keeps a sequential iterator and restarts after seeks", async () => {
  const { SequentialSampleCursor } = await importTypeScript("../core/engine/sequential-sample-cursor.ts");
  const decoderStarts = [];
  let decoderCount = 0;
  class Sample {
    constructor(timestamp) {
      this.timestamp = timestamp;
    }
    clone() {
      return new Sample(this.timestamp);
    }
    close() {}
  }
  const timestamps = [0, 1 / 30, 2 / 30, 3 / 30];
  const cursor = new SequentialSampleCursor((startTimestamp) => {
    decoderCount++;
    decoderStarts.push(startTimestamp);
    const firstAfterStart = timestamps.findIndex((timestamp) => timestamp > startTimestamp);
    const startIndex = Math.max(0, (firstAfterStart < 0 ? timestamps.length : firstAfterStart) - 1);
    return (async function* () {
      for (const timestamp of timestamps.slice(startIndex)) yield new Sample(timestamp);
    })();
  });

  assert.equal((await cursor.sampleAt(0)).timestamp, 0);
  assert.equal((await cursor.sampleAt(1 / 30)).timestamp, 1 / 30);
  assert.equal((await cursor.sampleAt(2 / 30)).timestamp, 2 / 30);
  assert.equal(decoderCount, 1);

  assert.equal((await cursor.sampleAt(0.01)).timestamp, 0);
  assert.equal(decoderCount, 2);
  assert.deepEqual(decoderStarts, [0, 0.01]);
  cursor.close();
});

test("inspector pointer navigation captures drags and wheel dolly stays bounded", async () => {
  const { inspectorDollyDistance } = await importTypeScript("../core/engine/inspector-camera-navigation.ts");
  assert.ok(inspectorDollyDistance(10, 100) > 10);
  assert.ok(inspectorDollyDistance(10, -100) < 10);
  assert.equal(inspectorDollyDistance(0.001, -10_000), 0.05);
  assert.equal(inspectorDollyDistance(1_000_000, 10_000), 100_000);

  const preview = await readFile(new URL("../components/preview-panel.tsx", import.meta.url), "utf8");
  assert.match(preview, /stage\.setPointerCapture\(pointerId\)/);
  assert.match(preview, /inspectorNavigationActiveRef\.current/);
  assert.match(preview, /moveInspectorCamera\("dolly", 0, delta\)/);
  assert.match(
    preview,
    /const beginInspectorNavigation[\s\S]*?if \(!inspectorView \|\| poppedOut \|\| event\.button !== 0\) return;/,
  );
  assert.match(preview, /const zoomInspectorCamera[\s\S]*?if \(!inspectorView \|\| poppedOut\) return;/);
  assert.match(preview, /state\.playing && !inspectorView/);
  assert.match(
    preview,
    /const beginCameraHandleDrag[\s\S]*?if \(!inspectorView \|\| poppedOut \|\| event\.button !== 0\) return;/,
  );

  const worker = await readFile(new URL("../core/engine/media.worker.ts", import.meta.url), "utf8");
  assert.match(worker, /previewView === "inspector",\s*cameraHandlesVisible/);
  assert.doesNotMatch(worker, /previewView === "inspector" && !playbackActive,\s*cameraHandlesVisible/);
});

test("sequenceEnd preserves an explicit duration and expands for content", async () => {
  const { alignExportRangeToSequence, sequenceEnd } = await importTypeScript("../core/interface/sequence-duration.ts");
  assert.equal(sequenceEnd([], 30, 12), 12);
  assert.equal(sequenceEnd([{ start: 2, duration: 3 }], 30, 12), 12);
  assert.equal(sequenceEnd([{ start: 10, duration: 5 }], 30, 12), 15);
  assert.deepEqual(alignExportRangeToSequence({ fps: 30, startTime: 4, endTime: 12, format: "mp4" }, 18), {
    fps: 30,
    startTime: 4,
    endTime: 18,
    format: "mp4",
  });
  assert.deepEqual(alignExportRangeToSequence({ fps: 30, startTime: 20, endTime: 24 }, 10), {
    fps: 30,
    startTime: 10 - 1 / 30,
    endTime: 10,
  });
});

test("timeline object double-click times clamp and snap to frame boundaries", async () => {
  const { createEmptyTimelineKeyframe, resolveTimelineKeyframeTime } = await importTypeScript(
    "../core/interface/timeline-keyframe.ts",
  );
  assert.equal(resolveTimelineKeyframeTime(1.26, 5, 10, true), 1.3);
  assert.equal(resolveTimelineKeyframeTime(1.26, 5, 10, false), 1.26);
  assert.equal(resolveTimelineKeyframeTime(-1, 5, 30, true), 0);
  assert.equal(resolveTimelineKeyframeTime(7, 5, 30, true), 5);
  assert.deepEqual(createEmptyTimelineKeyframe("key-1", 1.3), {
    id: "key-1",
    property: "",
    time: 1.3,
    value: 0,
    interpolation: "smooth",
  });
});

test("all timeline bars share one height while groups retain their membership range", async () => {
  const {
    TIMELINE_CLIP_HEIGHT,
    timelineClipHeight,
    timelineGroupHeight,
    timelineRect,
    assignTimelineGroups,
    hasGroupBoundaryCrossing,
    placeTimelineClip,
    expandGroupToValidBoundary,
  } = await importTypeScript("../core/interface/timeline-groups.ts");
  const base = { name: "Object", start: 0, duration: 10, offset: 0, y: 20, color: "#ffffff" };
  for (const kind of ["video", "audio", "title", "object", "filter", "group"]) {
    for (const groupHeight of [undefined, 52, 156, 500]) {
      assert.equal(timelineClipHeight({ ...base, id: kind, kind, groupHeight }), TIMELINE_CLIP_HEIGHT);
    }
  }
  const group = { ...base, id: "outer", kind: "group", groupHeight: 156 };
  const nested = { ...base, id: "inner", kind: "group", start: 1, duration: 6, y: 60, groupHeight: 80 };
  const title = { ...base, id: "title", kind: "title", textMode: "2d", start: 2, duration: 2, y: 90 };
  const clips = assignTimelineGroups([group, nested, title]);
  assert.equal(timelineGroupHeight(group), 156);
  assert.equal(timelineRect(group).bottom, 176);
  assert.equal(timelineRect(title).bottom, 122);
  assert.equal(clips[1].groupId, "outer");
  assert.equal(clips[2].groupId, "inner");
  assert.equal(hasGroupBoundaryCrossing(clips), false);
  const placed = placeTimelineClip(clips, { ...title, id: "new-title", y: 135 });
  assert.equal(placed.y, 140);
  assert.equal(placed.groupId, "outer");
  assert.equal(hasGroupBoundaryCrossing([...clips, placed]), false);
  const expanded = expandGroupToValidBoundary([{ ...title, y: 170 }], group);
  assert.equal(timelineRect(expanded).bottom, 202);
  assert.equal(timelineClipHeight(expanded), TIMELINE_CLIP_HEIGHT);
});

test("virtual timeline serializes only changed render nodes during color edits", async () => {
  const { VirtualTimeline } = await importTypeScript("../core/interface/virtual-timeline.ts");
  const timeline = new VirtualTimeline();
  const clips = Array.from({ length: 100 }, (_, index) => ({
    id: `clip-${index}`,
    sceneObject: { material: { color: 0xffffff } },
  }));
  timeline.snapshot(clips);
  const next = [...clips];
  next[0] = { ...clips[0], sceneObject: { material: { color: 0xff0000 } } };
  const stringify = JSON.stringify;
  let serializations = 0;
  JSON.stringify = (value, ...args) => {
    serializations++;
    return stringify(value, ...args);
  };
  let patch;
  try {
    patch = timeline.reconcile(next);
  } finally {
    JSON.stringify = stringify;
  }
  assert.equal(serializations, 1);
  assert.deepEqual(patch.upserts, [next[0]]);
  assert.deepEqual(patch.removes, []);
});

test("non-media timeline object keyframes scale proportionally with duration", async () => {
  const { scaleTimelineKeyframeTimes, shouldScaleTimelineKeyframesWithDuration } = await importTypeScript(
    "../core/interface/timeline-keyframe.ts",
  );
  const keyframes = [
    { id: "start", property: "opacity", time: 0, value: 0 },
    { id: "middle", property: "opacity", time: 2, value: 50 },
    { id: "end", property: "opacity", time: 5, value: 100 },
  ];

  assert.deepEqual(scaleTimelineKeyframeTimes(keyframes, 5, 8), [
    { id: "start", property: "opacity", time: 0, value: 0 },
    { id: "middle", property: "opacity", time: 3.2, value: 50 },
    { id: "end", property: "opacity", time: 8, value: 100 },
  ]);
  assert.equal(shouldScaleTimelineKeyframesWithDuration({ kind: "title" }), true);
  assert.equal(shouldScaleTimelineKeyframesWithDuration({ kind: "filter" }), true);
  assert.equal(shouldScaleTimelineKeyframesWithDuration({ kind: "object" }), true);
  assert.equal(shouldScaleTimelineKeyframesWithDuration({ kind: "object" }, { kind: "model" }), true);
  assert.equal(shouldScaleTimelineKeyframesWithDuration({ kind: "video" }, { kind: "video" }), false);
  assert.equal(shouldScaleTimelineKeyframesWithDuration({ kind: "audio" }, { kind: "audio" }), false);
  assert.equal(shouldScaleTimelineKeyframesWithDuration({ kind: "object" }, { kind: "image" }), false);
});

test("SVG files are accepted and converted to native Three.js vector meshes", async () => {
  const {
    isBrowserPreviewImageName,
    isImportImageName,
    isTextureImageFile,
    mediaKindForFile,
    SUPPORTED_MEDIA_EXTENSIONS,
  } = await importTypeScript("../core/interface/media-format.ts");
  assert.equal(SUPPORTED_MEDIA_EXTENSIONS.has("svg"), true);
  assert.equal(mediaKindForFile({ name: "vector.SVG", type: "" }), "image");
  assert.equal(mediaKindForFile({ name: "vector", type: "image/svg+xml" }), "image");
  assert.equal(isImportImageName("vector.svg"), true);
  assert.equal(isBrowserPreviewImageName("vector.svg"), true);
  assert.equal(isTextureImageFile({ name: "vector.svg", type: "image/svg+xml" }), false);
  const svgPipeline = await readFile(new URL("../core/interface/svg-image.ts", import.meta.url), "utf8");
  assert.match(svgPipeline, /from "three\/addons\/loaders\/SVGLoader\.js"/);
  assert.match(svgPipeline, /new SVGLoader\(\)\.parse/);
  assert.match(svgPipeline, /SVGLoader\.createShapes/);
  assert.match(svgPipeline, /SVGLoader\.pointsToStroke/);
  assert.doesNotMatch(svgPipeline, /createImageBitmap|toBlob|convertToBlob/);
  const workerPipeline = await readFile(new URL("../core/engine/media.worker.ts", import.meta.url), "utf8");
  assert.match(workerPipeline, /hydrateSvgImage/);
  assert.match(workerPipeline, /combineSvgMeshParts/);
});

test("MOV and CMAF are supported for import and export", async () => {
  const { isImportVideoName, mediaKindForFile, SUPPORTED_MEDIA_EXTENSIONS } = await importTypeScript(
    "../core/interface/media-format.ts",
  );
  assert.equal(SUPPORTED_MEDIA_EXTENSIONS.has("mov"), true);
  assert.equal(SUPPORTED_MEDIA_EXTENSIONS.has("m4s"), true);
  assert.equal(mediaKindForFile({ name: "clip.MOV", type: "" }), "video");
  assert.equal(mediaKindForFile({ name: "segment.M4S", type: "" }), "video");
  assert.equal(mediaKindForFile({ name: "audio.CMFA", type: "" }), "audio");
  assert.equal(isImportVideoName("track.cmfv"), true);

  const worker = await readFile(new URL("../core/engine/media.worker.ts", import.meta.url), "utf8");
  assert.match(worker, /new MovOutputFormat/);
  assert.match(worker, /new CmafOutputFormat/);
  assert.match(worker, /new Input\(\{ formats: ALL_FORMATS, source: source\.mediaSource,[\s\S]*?initInput/);
});

test("SVG parts retain painter order when combined into one Three.js mesh", async () => {
  const { combineSvgMeshParts } = await importTypeScript("../core/engine/svg-painter-order.ts");
  const combined = combineSvgMeshParts([
    { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2], color: 0xff0000, opacity: 1, renderOrder: 0 },
    { positions: [2, 2, 0, 3, 2, 0, 2, 3, 0], color: 0x0000ff, opacity: 0.5, renderOrder: 1 },
  ]);
  assert.deepEqual(combined.positions, [0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 2, 0, 3, 2, 0, 2, 3, 0]);
  assert.deepEqual(combined.indices, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(combined.groups, [
    { start: 0, count: 3, materialIndex: 0 },
    { start: 3, count: 3, materialIndex: 1 },
  ]);
});

test("Google Fonts catalog entries use jsDelivr repository paths", async () => {
  const { googleFontsCdnUrl, parseGoogleFontsCatalog } = await importTypeScript("../core/fonts/google-fonts.ts");
  const fonts = parseGoogleFontsCatalog({
    families: {
      Roboto: { fp: "./ofl/roboto/Roboto[wdth,wght].ttf" },
      Inconsolata: { fp: "./ofl/inconsolata/static/Inconsolata-Regular.ttf" },
      Unsafe: { fp: "../../private.ttf" },
    },
  });
  assert.equal(fonts.length, 2);
  const roboto = fonts.find((font) => font.family === "Roboto");
  assert.ok(roboto);
  assert.deepEqual(roboto, {
    postscriptName: "google-fonts:Roboto",
    fullName: "Roboto",
    family: "Roboto",
    style: "Regular",
    source: "google",
    googleFontsPath: "ofl/roboto/Roboto[wdth,wght].ttf",
  });
  assert.equal(
    googleFontsCdnUrl(roboto.googleFontsPath),
    "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/roboto/Roboto%5Bwdth%2Cwght%5D.ttf",
  );
});

test("Google Fonts metadata selects the normal face nearest weight 400", async () => {
  const { parseGoogleFontsMetadata } = await importTypeScript("../core/fonts/google-fonts.ts");
  const metadata = `fonts {
    style: "italic"
    weight: 400
    filename: "Example-Italic[wght].ttf"
  }
  fonts {
    style: "normal"
    weight: 700
    filename: "Example-Bold.ttf"
  }
  fonts {
    style: "normal"
    weight: 400
    filename: "Example-Regular.ttf"
  }`;
  assert.equal(
    parseGoogleFontsMetadata(metadata, "ofl/example/Example-Italic[wght].ttf"),
    "ofl/example/Example-Regular.ttf",
  );
});

test("Google Fonts resolves stale nested catalog paths through family metadata", async () => {
  const { loadGoogleFontData } = await importTypeScript("../core/fonts/google-fonts.ts");
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (String(url).endsWith("/ofl/inter/METADATA.pb"))
      return new Response(`name: "Inter"
fonts {
  style: "normal"
  weight: 400
  filename: "Inter[opsz,wght].ttf"
}`);
    if (String(url).endsWith("/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf")) return new Response(new Uint8Array([0, 1, 2]));
    return new Response("Not found", { status: 404 });
  };
  try {
    const blob = await loadGoogleFontData("ofl/inter/changed/Inter[opsz,wght].ttf", "Inter");
    assert.equal(blob.size, 3);
    assert.deepEqual(requests, [
      "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/inter/METADATA.pb",
      "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("variable font coordinates are normalized, clamped, and keyed deterministically", async () => {
  const { clampFontVariations, fontVariationCss, fontVariationId, fontVariationWeight, normalizeFontVariations } =
    await importTypeScript("../core/fonts/font-variation.ts");
  assert.deepEqual(normalizeFontVariations({ wght: 700, opsz: 18, bad: 3, wdth: Number.NaN }), { opsz: 18, wght: 700 });
  const axes = [
    { tag: "wght", name: "Weight", minValue: 100, defaultValue: 400, maxValue: 900 },
    { tag: "opsz", name: "Optical size", minValue: 14, defaultValue: 14, maxValue: 32 },
  ];
  assert.deepEqual(clampFontVariations({ wght: 1200 }, axes), { wght: 900, opsz: 14 });
  assert.equal(
    fontVariationId("google-fonts:Inter", { wght: 700, opsz: 18 }),
    "google-fonts:Inter#variation:opsz=18,wght=700",
  );
  assert.equal(fontVariationCss({ wght: 700, opsz: 18 }), '"opsz" 18, "wght" 700');
  assert.equal(fontVariationWeight({ wght: 725 }), 725);
  assert.equal(fontVariationWeight({ wght: 1200 }), 1000);
  assert.equal(fontVariationWeight({ opsz: 18 }), undefined);
});

test("text letter spacing uses a clamped percentage of font size", async () => {
  const { clampTextLetterSpacing, text2DOutlinePixels, textKeyframePropertyOptions, textLetterSpacingDistance } =
    await importTypeScript("../core/interface/text-spacing.ts");
  assert.equal(clampTextLetterSpacing(-150), -100);
  assert.equal(clampTextLetterSpacing(450), 300);
  assert.equal(textLetterSpacingDistance(2, 25), 0.5);
  assert.equal(textLetterSpacingDistance(1.2, -50), -0.6);
  assert.equal(text2DOutlinePixels(6), 6);
  assert.equal(text2DOutlinePixels(-2), 0);
  assert.ok(textKeyframePropertyOptions("2d").some(([property]) => property === "letterSpacing"));
  assert.ok(textKeyframePropertyOptions("3d").some(([property]) => property === "letterSpacing"));
  assert.ok(!textKeyframePropertyOptions("2d").some(([property]) => property === "textDepth"));
  assert.ok(textKeyframePropertyOptions("3d").some(([property]) => property === "textDepth"));
});

test("audio waveform peaks follow trim, duration, speed, and include the clip end", async () => {
  const { AUDIO_WAVEFORM_VERSION, accumulateAudioWaveformPeaks, audioWaveformPeakCount, clipWaveformPeaks } =
    await importTypeScript("../core/interface/audio-waveform.ts");
  assert.equal(AUDIO_WAVEFORM_VERSION, 2);
  assert.equal(audioWaveformPeakCount(1), 256);
  assert.equal(audioWaveformPeakCount(200), 8_192);

  const source = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  assert.deepEqual(clipWaveformPeaks(source, 10, { offset: 2, duration: 2, speed: 100 }, 2), [2, 3]);
  assert.deepEqual(clipWaveformPeaks(source, 10, { offset: 2, duration: 2, speed: 200 }, 2), [3, 5]);
  assert.deepEqual(clipWaveformPeaks(source, 10, { offset: 8, duration: 2, speed: 100 }, 4), [8, 8, 9, 9]);

  const decoded = [0, 0, 0, 0];
  accumulateAudioWaveformPeaks(decoded, 1, new Float32Array([0.1, -0.8, 0.2, 0.3, -0.4, 0.1, 0.25, -0.9]), 4, 2, 4, 0);
  [0.8, 0.3, 0.4, 0.9].forEach((expected, index) => assert.ok(Math.abs(decoded[index] - expected) < 1e-6));
});

test("audio waveform zoom preserves the time beneath the pointer", async () => {
  const { audioWaveformScrollForAnchor, audioWaveformTimeAtPointer, clampAudioWaveformZoom } = await importTypeScript(
    "../core/interface/audio-waveform-viewport.ts",
  );
  assert.equal(clampAudioWaveformZoom(0.5), 1);
  assert.equal(clampAudioWaveformZoom(100), 64);

  const duration = 20;
  const viewportWidth = 500;
  const pointerX = 125;
  const initialTime = audioWaveformTimeAtPointer(375, pointerX, 2, duration, viewportWidth);
  assert.equal(initialTime, 10);
  const zoomedScroll = audioWaveformScrollForAnchor(initialTime, pointerX, 4, duration, viewportWidth);
  assert.equal(zoomedScroll, 875);
  assert.equal(audioWaveformTimeAtPointer(zoomedScroll, pointerX, 4, duration, viewportWidth), initialTime);
  assert.equal(audioWaveformScrollForAnchor(duration, pointerX, 4, duration, viewportWidth), 1_500);
});

test("clip action order is retained after applicability filtering", async () => {
  const { resolveClipPropertyActions } = await importTypeScript("../core/interface/clip-actions.ts");
  const clip = {
    kind: "video",
    propertyActions: [
      { id: "effects", kind: "effects" },
      { id: "grade", kind: "colorGrading" },
      { id: "duplicate", kind: "effects" },
      { id: "invalid", kind: "sceneGraph" },
    ],
  };
  assert.deepEqual(
    resolveClipPropertyActions(clip).map((action) => action.id),
    ["effects", "grade"],
  );
});

test("timeline transitions are identical at clip boundaries and overlap in the middle", async () => {
  const { clipTransitionGain } = await importTypeScript("../core/interface/sequencer-state.ts");
  const clip = { duration: 10, transitionIn: 2, transitionOut: 4 };
  assert.equal(clipTransitionGain(clip, 0), 0);
  assert.equal(clipTransitionGain(clip, 2), 1);
  assert.equal(clipTransitionGain(clip, 8), 0.5);
  assert.equal(clipTransitionGain(clip, 10), 0);
});

test("timeline draw hierarchy follows 3D Z positions independently of row placement", async () => {
  const { orderedTimelineFilters, orderedVisualClips } = await importTypeScript(
    "../core/interface/timeline-draw-order.ts",
  );
  const clips = [
    { id: "front", kind: "video", y: 240, positionZ: 12 },
    { id: "back", kind: "video", y: 20, positionZ: -4 },
    { id: "middle", kind: "title", y: 120, positionZ: 3 },
    { id: "filter-front", kind: "filter", y: 180, positionZ: 9 },
    { id: "filter-back", kind: "filter", y: 40, positionZ: -2 },
    { id: "group", kind: "group", y: 0 },
  ];
  assert.deepEqual(
    orderedVisualClips(clips).map((clip) => clip.id),
    ["back", "middle", "front"],
  );
  assert.deepEqual(
    orderedTimelineFilters(clips).map((clip) => clip.id),
    ["filter-back", "filter-front"],
  );
});

test("equal-Z clips retain source order instead of using timeline Y or legacy stack order", async () => {
  const { orderedVisualClips } = await importTypeScript("../core/interface/timeline-draw-order.ts");
  const clips = [
    { id: "bottom", kind: "video", y: 240, positionZ: 0, stackOrder: 99 },
    { id: "top", kind: "video", y: 20, positionZ: 0, stackOrder: -99 },
  ];
  assert.deepEqual(
    orderedVisualClips(clips).map((clip) => clip.id),
    ["bottom", "top"],
  );
});

test("camera cuts select the latest camera at or before the playhead", async () => {
  const { cameraForTime } = await importTypeScript("../core/interface/sequencer-state.ts");
  const a = { id: "a" };
  const b = { id: "b" };
  const scene = {
    camera: a,
    cameras: [a, b],
    cameraCuts: [
      { id: "cut-b", time: 4, cameraId: "b" },
      { id: "cut-a", time: 9, cameraId: "a" },
    ],
  };
  assert.equal(cameraForTime(scene, 3).id, "a");
  assert.equal(cameraForTime(scene, 4).id, "b");
  assert.equal(cameraForTime(scene, 12).id, "a");
});

test("preview picking inherits the visible camera layer mask", async () => {
  const { matchPreviewLayerMask } = await importTypeScript("../core/engine/editor-layers.ts");
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.z = 5;
  camera.lookAt(0, 0, 0);
  camera.layers.enableAll();
  camera.layers.disable(31);
  camera.updateMatrixWorld(true);

  const timelineObject = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  timelineObject.name = "timeline-object";
  const inspectorHelper = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  inspectorHelper.name = "inspector-helper";
  inspectorHelper.position.z = 2;
  inspectorHelper.layers.set(31);
  inspectorHelper.updateMatrixWorld(true);

  const picker = new THREE.Raycaster();
  picker.layers.enableAll();
  matchPreviewLayerMask(picker, camera);
  picker.setFromCamera(new THREE.Vector2(0, 0), camera);
  assert.deepEqual(
    picker.intersectObjects([inspectorHelper, timelineObject]).map((hit) => hit.object.name),
    ["timeline-object", "timeline-object"],
  );
});

test("3D preview transform handles expose rectangular resize and bounds hit areas", async () => {
  const { ThreeTransformHandles } = await importThreeTransformHandles();
  const scene = new THREE.Scene();
  const root = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial());
  scene.add(root);

  const camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
  camera.position.z = 10;
  camera.lookAt(0, 0, 0);
  camera.layers.enable(30);
  camera.updateMatrixWorld(true);

  const transformHandles = new ThreeTransformHandles(scene);
  transformHandles.sync(root, camera, 1_000, "initial");
  scene.updateMatrixWorld(true);

  const picker = new THREE.Raycaster();
  picker.layers.set(30);
  const hitsAt = (x, y) => {
    picker.setFromCamera(new THREE.Vector2(x / 5, y / 5), camera);
    return picker.intersectObject(transformHandles.pickRoot, true);
  };

  assert.ok(hitsAt(1.08, 1.08).some((hit) => hit.object.userData.gfxTransformHandleKind === "ne"));
  assert.ok(hitsAt(0.9, 0.9).some((hit) => hit.object.userData.gfxTransformBounds === true));
  for (const handle of ["nw", "n", "ne", "e", "se", "s", "sw", "w", "rotation"]) {
    const foreground = transformHandles.pickRoot.getObjectByName(`editor:transform-handle:${handle}`);
    const shadow = transformHandles.pickRoot.getObjectByName(`editor:transform-handle-shadow:${handle}`);
    assert.ok(foreground && shadow);
    assert.deepEqual(shadow.position.toArray(), foreground.position.toArray());
  }

  transformHandles.dispose();
  root.geometry.dispose();
  root.material.dispose();
  delete globalThis.__gfxutlThreeTest;
});

test("preview focus distinguishes clicks from pointer drags", async () => {
  const { isPreviewPointerDrag } = await importTypeScript("../core/interface/preview-pointer.ts");
  assert.equal(isPreviewPointerDrag(20, 20, 22, 22), false);
  assert.equal(isPreviewPointerDrag(20, 20, 23, 20), true);
  assert.equal(isPreviewPointerDrag(20, 20, 35, 42), true);
});

test("preview resize preserves aspect ratio while Shift is held", async () => {
  const { resolvePreviewResize } = await importTypeScript("../core/interface/preview-resize.ts");
  const result = resolvePreviewResize({
    startWidth: 4,
    startHeight: 2,
    startScaleX: 100,
    startScaleY: 100,
    localX: 4,
    localY: 1.5,
    directionX: 1,
    directionY: 1,
    preserveAspect: true,
    fromCenter: false,
  });
  assert.equal(result.width / result.height, 2);
  assert.equal(result.scaleX, result.scaleY);
});

test("preview resize keeps its center while Ctrl is held", async () => {
  const { resolvePreviewResize } = await importTypeScript("../core/interface/preview-resize.ts");
  const result = resolvePreviewResize({
    startWidth: 4,
    startHeight: 2,
    startScaleX: 100,
    startScaleY: 100,
    localX: 3,
    localY: 0,
    directionX: 1,
    directionY: 0,
    preserveAspect: false,
    fromCenter: true,
  });
  assert.equal(result.width, 6);
  assert.equal(result.centerOffsetX, 0);
  assert.equal(result.centerOffsetY, 0);
});

test("timeline Shift-drag locks movement to its dominant axis", async () => {
  const { constrainTimelineDrag, resolveTimelineDragAxis } = await importTypeScript(
    "../core/interface/timeline-drag.ts",
  );
  const horizontal = resolveTimelineDragAxis(12, 5, null, true);
  assert.equal(horizontal, "horizontal");
  assert.deepEqual(constrainTimelineDrag(12, 5, horizontal), { deltaX: 12, deltaY: 0 });

  const vertical = resolveTimelineDragAxis(3, -9, null, true);
  assert.equal(vertical, "vertical");
  assert.deepEqual(constrainTimelineDrag(3, -9, vertical), { deltaX: 0, deltaY: -9 });
  assert.equal(resolveTimelineDragAxis(30, 1, vertical, true), "vertical");
  assert.equal(resolveTimelineDragAxis(30, 1, vertical, false), null);
});

test("timeline resize alignment offers the playhead for either clip edge", async () => {
  const { findTimelinePlayheadAlignment } = await importTypeScript("../core/interface/timeline-playhead-alignment.ts");
  assert.deepEqual(findTimelinePlayheadAlignment({ start: 4.5, duration: 2 }, 5, 10, ["start"]), {
    distance: 5,
    start: 5,
    time: 5,
    movingEdge: "start",
  });
  assert.deepEqual(findTimelinePlayheadAlignment({ start: 2, duration: 2.5 }, 5, 10, ["end"]), {
    distance: 5,
    start: 2.5,
    time: 5,
    movingEdge: "end",
  });
  assert.equal(findTimelinePlayheadAlignment({ start: 4, duration: 2 }, 5, 10, ["start"]), null);
});

test("live panel resizing coalesces layout and defers expensive viewport work", async () => {
  const { createAnimationFrameBatch } = await importTypeScript("../core/interface/panel-resize-session.ts");
  const callbacks = [];
  const cancelled = [];
  const applied = [];
  let nextHandle = 0;
  const batch = createAnimationFrameBatch(
    (callback) => {
      callbacks.push(callback);
      return ++nextHandle;
    },
    (handle) => cancelled.push(handle),
    (value) => applied.push(value),
  );
  batch.schedule(280);
  batch.schedule(320);
  assert.equal(callbacks.length, 1);
  callbacks.shift()(0);
  assert.deepEqual(applied, [320]);
  batch.schedule(360);
  batch.flush();
  assert.deepEqual(cancelled, [2]);
  assert.deepEqual(applied, [320, 360]);
  batch.schedule(400);
  batch.cancel();
  batch.flush();
  assert.deepEqual(cancelled, [2, 3]);
  assert.deepEqual(applied, [320, 360]);

  const resizers = await readFile(new URL("../components/panel-resizers.tsx", import.meta.url), "utf8");
  assert.match(resizers, /const move[\s\S]*?layoutUpdates\.schedule\(finalValue\)/);
  assert.match(resizers, /const end[\s\S]*?controller\.setLayout\(\{ \[key\]: finalValue \}, true\)/);
  const preview = await readFile(new URL("../components/preview-panel.tsx", import.meta.url), "utf8");
  assert.match(preview, /document\.body\.classList\.contains\("is-resizing"\)/);
  assert.match(preview, /addEventListener\(PANEL_RESIZE_END_EVENT, resize\)/);
  const timeline = await readFile(new URL("../components/timeline-panel.tsx", import.meta.url), "utf8");
  assert.match(timeline, /document\.body\.classList\.contains\("is-resizing"\)/);
  assert.match(timeline, /addEventListener\(PANEL_RESIZE_END_EVENT, schedule\)/);
});

test("timeline ruler hover seek accounts for scrolling and clamps to the sequence", async () => {
  const { timelineRulerSeekTime } = await importTypeScript("../core/interface/timeline-ruler-seek.ts");
  assert.equal(timelineRulerSeekTime(50, 150, 20, 30), 10);
  assert.equal(timelineRulerSeekTime(-10, 0, 20, 30), 0);
  assert.equal(timelineRulerSeekTime(900, 0, 20, 30), 30);
});

test("the timeline thumbnail lane remains serial and can cancel pending requests", async () => {
  const { AsyncMessageLane } = await importTypeScript("../core/engine/async-message-lane.ts");
  const handled = [];
  const releases = [];
  const lane = new AsyncMessageLane(async (message) => {
    handled.push(`start:${message}`);
    await new Promise((resolve) => releases.push(resolve));
    handled.push(`end:${message}`);
  });

  lane.enqueue("a");
  lane.enqueue("b");
  lane.enqueue("c");
  assert.equal(
    lane.remove((message) => message === "b"),
    1,
  );
  await Promise.resolve();
  assert.deepEqual(handled, ["start:a"]);
  assert.equal(
    lane.hasActive((message) => message === "a"),
    true,
  );
  assert.equal(
    lane.hasActive((message) => message === "c"),
    false,
  );
  releases.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(handled, ["start:a", "end:a", "start:c"]);
  assert.equal(
    lane.hasActive((message) => message === "a"),
    false,
  );
  assert.equal(
    lane.hasActive((message) => message === "c"),
    true,
  );
  releases.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(handled, ["start:a", "end:a", "start:c", "end:c"]);
  assert.equal(
    lane.hasActive(() => true),
    false,
  );
});

test("video export collects clip, material, background, and environment assets", async () => {
  const { collectExportAssetIds } = await importTypeScript("../core/interface/export-resources.ts");
  const sceneSettings = {
    background: { backgroundAssetId: "background", environmentAssetId: "environment" },
  };
  const clips = [
    {
      assetId: "video",
      masks: [{ sourceAssetId: "clip-mask" }],
      sceneObject: {
        material: { mapAssetId: "albedo", normalMapAssetId: "normal", masks: [{ sourceAssetId: "material-mask" }] },
      },
    },
    { assetId: "video", sceneObject: { material: { emissiveMapAssetId: "emissive" } } },
  ];
  const objects = [{ material: { roughnessMapAssetId: "roughness" } }];
  assert.deepEqual(collectExportAssetIds(clips, sceneSettings, objects), [
    "background",
    "environment",
    "video",
    "clip-mask",
    "albedo",
    "normal",
    "material-mask",
    "emissive",
    "roughness",
  ]);
});

test("Ctrl+Meta+number resolves preview tabs in their visible order", async () => {
  const { resolvePreviewTabShortcut } = await importTypeScript("../core/interface/preview-tab-shortcut.ts");
  const shortcut = (key, overrides = {}) =>
    resolvePreviewTabShortcut(
      {
        key,
        ctrlKey: true,
        metaKey: true,
        altKey: false,
        shiftKey: false,
        ...overrides,
      },
      ["clip-a", "clip-b"],
    );

  assert.deepEqual(shortcut("1"), { kind: "view", view: "inspector" });
  assert.deepEqual(shortcut("2"), { kind: "view", view: "camera" });
  assert.deepEqual(shortcut("3"), { kind: "clip", clipId: "clip-a" });
  assert.deepEqual(shortcut("4"), { kind: "clip", clipId: "clip-b" });
  assert.equal(shortcut("5"), null);
  assert.equal(shortcut("Control"), null);
  assert.equal(shortcut("1", { metaKey: false }), null);
  assert.equal(shortcut("1", { ctrlKey: false }), null);
});

test("S3 addresses normalize prefixes and support path and virtual-host styles", async () => {
  const { normalizeS3Endpoint, normalizeS3Prefix, s3ObjectUrl } = await importTypeScript(
    "../core/interface/s3-address.ts",
  );
  const endpoint = normalizeS3Endpoint(" https://user:secret@storage.example.test/api?discard=1#fragment ");
  assert.equal(endpoint.href, "https://storage.example.test/api/");
  assert.equal(normalizeS3Prefix("/projects/demo"), "projects/demo/");
  assert.equal(normalizeS3Prefix(""), "");
  assert.equal(
    s3ObjectUrl(endpoint, "media bucket", "素材/demo #1.mp4", true).href,
    "https://storage.example.test/api/media%20bucket/%E7%B4%A0%E6%9D%90/demo%20%231.mp4",
  );
  assert.equal(
    s3ObjectUrl(new URL("https://storage.example.test/"), "media", "folder/image.png", false).href,
    "https://media.storage.example.test/folder/image.png",
  );
  assert.equal(
    s3ObjectUrl(new URL("https://storage.example.test/"), "media", "folder//image.png", true).href,
    "https://storage.example.test/media/folder//image.png",
  );
});

test("preview crop preserves the opposite edge and shrinks the rendered plane", async () => {
  const { clampCropInsets, croppedPlaneGeometry, resolveCropDrag } = await importTypeScript(
    "../core/protocol/preview-crop.ts",
  );
  assert.deepEqual(clampCropInsets(1000, 500, { left: -4, right: 1200, top: 50, bottom: 800 }), {
    left: 0,
    right: 999,
    top: 50,
    bottom: 449,
  });
  assert.deepEqual(croppedPlaneGeometry(1000, 500, 10, 5, { left: 100, right: 200, top: 50, bottom: 100 }), {
    left: 100,
    right: 200,
    top: 50,
    bottom: 100,
    width: 7,
    height: 3.5,
    offsetX: -0.5,
    offsetY: 0.25,
    repeatX: 0.7,
    repeatY: 0.7,
  });
  assert.deepEqual(
    resolveCropDrag({
      sourceWidth: 1000,
      sourceHeight: 500,
      start: { left: 100, right: 200, top: 50, bottom: 100 },
      handle: "nw",
      localDeltaX: 1,
      localDeltaY: -0.5,
      pixelsPerWorldX: 100,
      pixelsPerWorldY: 100,
    }),
    { left: 200, right: 200, top: 100, bottom: 100 },
  );
  assert.deepEqual(
    resolveCropDrag({
      sourceWidth: 1000,
      sourceHeight: 500,
      start: { left: 100, right: 200, top: 50, bottom: 100 },
      handle: "se",
      localDeltaX: -20,
      localDeltaY: 20,
      pixelsPerWorldX: 100,
      pixelsPerWorldY: 100,
    }),
    { left: 100, right: 899, top: 50, bottom: 449 },
  );
});

test("the Three.js geometry catalog exposes every core geometry with usable defaults", async () => {
  const { defaultThreeGeometry, THREE_GEOMETRY_CATALOG } = await importTypeScript(
    "../core/protocol/three-geometry-catalog.ts",
  );
  const expected = [
    "BoxGeometry",
    "BufferGeometry",
    "CapsuleGeometry",
    "CircleGeometry",
    "ConeGeometry",
    "CylinderGeometry",
    "DodecahedronGeometry",
    "EdgesGeometry",
    "ExtrudeGeometry",
    "IcosahedronGeometry",
    "InstancedBufferGeometry",
    "LatheGeometry",
    "OctahedronGeometry",
    "PlaneGeometry",
    "PolyhedronGeometry",
    "RingGeometry",
    "ShapeGeometry",
    "SphereGeometry",
    "TetrahedronGeometry",
    "TorusGeometry",
    "TorusKnotGeometry",
    "TubeGeometry",
    "WireframeGeometry",
  ];
  assert.deepEqual(
    THREE_GEOMETRY_CATALOG.map(({ className }) => className),
    expected,
  );
  assert.deepEqual(
    THREE_GEOMETRY_CATALOG.map(({ className }) => className).toSorted(),
    Object.keys(THREE)
      .filter((name) => name.endsWith("Geometry"))
      .toSorted(),
  );
  assert.equal(new Set(THREE_GEOMETRY_CATALOG.map(({ kind }) => kind)).size, expected.length);
  for (const { kind, className } of THREE_GEOMETRY_CATALOG) {
    assert.equal(typeof THREE[className], "function", `${className} must be exported by three`);
    const spec = defaultThreeGeometry("geometry", kind);
    assert.equal(spec.id, "geometry");
    assert.equal(spec.kind, kind);
  }
  assert.ok(defaultThreeGeometry("lathe", "lathe").points2D.length >= 2);
  assert.ok(defaultThreeGeometry("tube", "tube").points3D.length >= 2);
  assert.ok(defaultThreeGeometry("polyhedron", "polyhedron").vertices.length >= 9);
  assert.ok(defaultThreeGeometry("buffer", "buffer").vertices.length >= 9);
  assert.ok(defaultThreeGeometry("instanced", "instancedBuffer").vertices.length >= 9);
});

test("preview rendering preserves the native device pixel ratio", async () => {
  const { nativePreviewPixelRatio } = await importTypeScript("../core/protocol/preview-resolution.ts");
  assert.equal(nativePreviewPixelRatio(1), 1);
  assert.equal(nativePreviewPixelRatio(1.5), 1.5);
  assert.equal(nativePreviewPixelRatio(2), 2);
  assert.equal(nativePreviewPixelRatio(3.5), 3.5);
  assert.equal(nativePreviewPixelRatio(Number.NaN), 1);
  assert.equal(nativePreviewPixelRatio(0), 1);
});

test("isolated object previews use a fixed camera-independent orthographic frame", async () => {
  const { OBJECT_PREVIEW_WORLD_HEIGHT, objectPreviewFrustum } = await importTypeScript(
    "../core/protocol/object-preview-camera.ts",
  );
  assert.equal(OBJECT_PREVIEW_WORLD_HEIGHT, 9);
  assert.deepEqual(objectPreviewFrustum(16 / 9), { left: -8, right: 8, top: 4.5, bottom: -4.5 });
  assert.deepEqual(objectPreviewFrustum(Number.NaN), { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5 });
});

test("the AviUtl-compatible effect set is wired through definitions, UI, and the shared shader stack", async () => {
  const kinds = [
    "monochrome",
    "invert",
    "colorKey",
    "luminanceKey",
    "colorRange",
    "colorShift",
    "gradient",
    "noise",
    "edge",
    "sharpen",
    "blur",
    "boundaryBlur",
    "radialBlur",
    "directionalBlur",
    "lensBlur",
    "emission",
    "glow",
    "outline",
    "shadow",
    "wipe",
    "displacement",
  ];
  const [protocol, controller, inspector, nodes] = await Promise.all([
    readFile(new URL("../core/protocol/engine-protocol.ts", import.meta.url), "utf8"),
    readFile(new URL("../core/interface/editor-controller.ts", import.meta.url), "utf8"),
    readFile(new URL("../components/inspector-panel.tsx", import.meta.url), "utf8"),
    readFile(new URL("../core/engine/clip-effect-nodes.ts", import.meta.url), "utf8"),
  ]);
  for (const kind of kinds) {
    assert.match(protocol, new RegExp(`\\| "${kind}"`), `${kind} protocol kind`);
    assert.match(controller, new RegExp(`\\n    ${kind}: \\{`), `${kind} defaults`);
    assert.match(inspector, new RegExp(`value="${kind}"`), `${kind} add menu`);
    assert.match(
      inspector,
      new RegExp(`effect\\.kind === "${kind}"|effect\\.kind === "[^\"]+" \\|\\| effect\\.kind === "${kind}"`),
      `${kind} parameters`,
    );
    assert.match(
      nodes,
      new RegExp(`effect\\.kind === "${kind}"|effect\\.kind === "[^\"]+" \\|\\| effect\\.kind === "${kind}"`),
      `${kind} shader implementation`,
    );
  }
});

test("inspector property controls route Ctrl+Z and Ctrl+Y to editor history", async () => {
  const { shouldHandleEditorHistoryShortcut } = await importTypeScript("../core/interface/editor-history-shortcut.ts");
  assert.equal(shouldHandleEditorHistoryShortcut(null), true);
  assert.equal(
    shouldHandleEditorHistoryShortcut({ tagName: "input", inputType: "number", insideInspector: true }),
    true,
  );
  assert.equal(
    shouldHandleEditorHistoryShortcut({ tagName: "input", inputType: "range", insideInspector: true }),
    true,
  );
  assert.equal(
    shouldHandleEditorHistoryShortcut({ tagName: "input", inputType: "checkbox", insideInspector: true }),
    true,
  );
  assert.equal(shouldHandleEditorHistoryShortcut({ tagName: "select", insideInspector: true }), true);
  assert.equal(
    shouldHandleEditorHistoryShortcut({ tagName: "input", inputType: "text", insideInspector: true }),
    false,
  );
  assert.equal(shouldHandleEditorHistoryShortcut({ tagName: "textarea", insideInspector: true }), false);
  assert.equal(
    shouldHandleEditorHistoryShortcut({ tagName: "input", inputType: "number", insideInspector: false }),
    false,
  );
});

test("visual opacity combines the property and effect stack and updates its live uniform", async () => {
  const { resolveVisualOpacity, updateVisualOpacityControl } = await importTypeScript(
    "../core/engine/visual-opacity.ts",
  );
  const opacityEffect = { kind: "opacity", enabled: true, params: { amount: 40 } };
  assert.equal(resolveVisualOpacity(50, [opacityEffect]), 0.2);
  assert.equal(resolveVisualOpacity(50, [{ ...opacityEffect, enabled: false }]), 0.5);
  assert.equal(resolveVisualOpacity(50, [{ ...opacityEffect, filterRegion: {} }]), 0.5);
  assert.equal(resolveVisualOpacity(250, []), 1);
  const opacityNode = { value: 1 };
  const material = { opacity: 1, userData: { gfxOpacityNode: opacityNode } };
  assert.equal(updateVisualOpacityControl(material, 0.25), 0.25);
  assert.equal(material.opacity, 0.25);
  assert.equal(opacityNode.value, 0.25);
});
