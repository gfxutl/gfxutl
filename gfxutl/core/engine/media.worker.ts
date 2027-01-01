/// <reference lib="webworker" />

import * as THREE from "three/webgpu";
import {
  abs,
  cos,
  distance,
  float,
  Fn,
  hue,
  instanceIndex,
  length,
  luminance,
  max,
  min,
  mix,
  positionLocal,
  pow,
  saturation,
  sin,
  smoothstep,
  storage,
  texture as textureNode,
  textureSize,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  vertexIndex,
} from "three/tsl";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  StreamTarget,
  CanvasSource,
  CmafOutputFormat,
  Input,
  MovOutputFormat,
  Mp4OutputFormat,
  Output,
  Quality,
  type VideoSample,
  VideoSampleSink,
  WebMOutputFormat,
} from "mediabunny";
import type {
  AudioProcessingSpec,
  CameraHandleKind,
  ClipEffect,
  ClipKeyframe,
  EngineRequest,
  EngineResponse,
  FilterRegion,
  MediaFileSource,
  PreviewPickResult,
  PreviewView,
  RenderClip,
  RenderFilter,
  SceneKeyframe,
  SceneObjectSpec,
  SceneSettings,
  SvgAssetSpec,
  TimelinePatch,
  TimelineSnapshot,
  TransformHandleKind,
} from "../protocol/engine-protocol";
import { ExportWriteBridge } from "./export-write-bridge";
import { MEDIA_READ_CACHE_BYTES } from "./resource-memory";
import { collectExportAssetIds } from "../interface/export-resources";
import { decodeRasterImage, fitImageSize } from "./image-resolution";
import { OwnedResources } from "./owned-resources";
import { DecodedPreviewQueue } from "./decoded-preview-queue";
import { GpuFrameRetirement, submittedGpuWork } from "./gpu-frame-retirement";
import { AdaptivePreviewQuality, PreviewPerformance, type PreviewFrameTiming } from "./preview-performance";
import { RamPreviewCache } from "./ram-preview-cache";
import {
  createRenderPipeline,
  renderPipelineSettingsSignature,
  shadowTypeFrom,
  ThreeRendererCore,
  toneMappingFrom,
} from "./three-renderer-core";
import { ThreeSceneCore } from "./three-scene-core";
import { registerLocalFont, registerLocalFontVariation, releaseLocalFonts } from "./three-geometry-factory";
import { MediaBuffer } from "./media-buffer";
import { RendererPluginRuntime } from "./renderer-plugin-runtime";
import { ThreeCameraHandles } from "./three-camera-handles";
import { ThreeTransformHandles } from "./three-transform-handles";
import { combineSvgMeshParts } from "./svg-painter-order";
import { matchPreviewLayerMask } from "./editor-layers";
import { classifyFilterRegion, createFilterRegionNodeCache } from "./filter-region-nodes";
import { isNeutralClipEffect, isNeutralColorGrading } from "./effect-optimization";
import { cameraForTime, clipTransitionGain } from "../interface/sequencer-state";
import { AsyncMessageLane } from "./async-message-lane";
import { accumulateAudioWaveformPeaks, audioWaveformPeakCount } from "../interface/audio-waveform";
import { croppedPlaneGeometry } from "../protocol/preview-crop";
import { applyClipEffectNodes, clipEffectChangesAlpha, setEffectResolutionLimit } from "./clip-effect-nodes";
import { applyClipMaskNodes } from "./clip-mask-nodes";
import { resolveVisualOpacity, updateVisualOpacityControl } from "./visual-opacity";
import { SequentialSampleCursor } from "./sequential-sample-cursor";
import { enableExternalVideoTextures } from "./external-video-textures";
import { PresentedPreviewFrame } from "./presented-preview-frame";
import { previewTextBounds } from "./preview-text-bounds";
import { ThreeTextCaret } from "./three-text-caret";
import { previewTextCaretOffset } from "./preview-text-caret";
import { EffectColorBindings, isShaderEffect, maskStructure, shaderEffectStructure } from "./effect-color-bindings";

const worker = self as unknown as DedicatedWorkerGlobalScope;
const canceledExports = new Set<string>();
const exportMediaFiles = new Map<string, Extract<EngineRequest, { type: "export-media-register" }>>();
let exportWriteBridge: ExportWriteBridge | undefined;
let exportAssetSignature = "";
let fullResolutionImages = false;
let exclusiveMediaOperation = false;
let exportVideoTime = 0;

function createExportTarget(requestId: string, target: "media" | "init") {
  exportWriteBridge ??= new ExportWriteBridge((sequence, outputTarget, data, position) => {
    send({ type: "export-write", requestId, sequence, target: outputTarget, data, position }, [data.buffer]);
  });
  return new StreamTarget(
    new WritableStream({
      write: (chunk) => exportWriteBridge!.write(target, chunk.data, chunk.position),
    }),
    { chunked: true, chunkSize: 1024 * 1024 },
  );
}

async function prepareExportAssets(clips: RenderClip[], settings: SceneSettings, time: number) {
  const active = clips.filter((clip) => time >= clip.start && time < clip.start + clip.duration);
  const ids = collectExportAssetIds(active, settings, standaloneObjects.values());
  const signature = ids.slice().sort().join("\0");
  if (signature === exportAssetSignature) return;
  exportAssetSignature = signature;
  mediaBuffer.setGraph({
    revision: 0,
    roots: ids,
    nodes: ids.map((assetId, priority) => ({
      assetId,
      size: 1,
      active: true,
      priority,
      occurrences: 1,
      timelineTime: time,
    })),
    edges: [],
  });
  for (const id of ids) {
    if (mediaBuffer.has(id)) continue;
    const registration = exportMediaFiles.get(id);
    if (!registration) throw new Error(`書き出し素材 ${id} がありません`);
    await mediaBuffer.load(id, registration.source, registration.file, registration.initFile);
    bufferedAssets.set(id, {
      kind: registration.kind === "image" ? "image" : registration.kind === "model" ? "model" : "media",
      source: registration.source,
      svg: registration.svg,
    });
    await hydrateBufferedAsset(id);
  }
  mediaBuffer.reconcile();
  graphics?.applySettings(settings);
}

async function* exportAudioSamples(assetId: string, start: number, end: number) {
  const registration = exportMediaFiles.get(assetId);
  if (!registration) return;
  const { input, initInput } = createMediaInput({
    mediaSource: new BlobSource(registration.file, { maxCacheSize: MEDIA_READ_CACHE_BYTES }),
    initMediaSource: registration.initFile
      ? new BlobSource(registration.initFile, { maxCacheSize: MEDIA_READ_CACHE_BYTES })
      : undefined,
  });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (track) yield* new AudioSampleSink(track).samples(start, end);
  } finally {
    input.dispose();
    initInput?.dispose();
  }
}

function denyExternalConnections() {
  const unavailable = () => {
    throw new TypeError("レンダラーWorkerからの外部接続は禁止されています");
  };
  Object.defineProperty(globalThis, "fetch", {
    configurable: false,
    enumerable: true,
    writable: false,
    value: () => Promise.reject(new TypeError("レンダラーWorkerからのfetchは禁止されています")),
  });
  for (const name of [
    "WebSocket",
    "EventSource",
    "XMLHttpRequest",
    "WebTransport",
    "RTCPeerConnection",
    "webkitRTCPeerConnection",
    "importScripts",
  ] as const) {
    if (name in globalThis)
      Object.defineProperty(globalThis, name, { configurable: false, writable: false, value: unavailable });
  }
}

denyExternalConnections();
let channelPort: MessagePort | null = null;
let projectGeneration = 0;
let requestedGeneration = 0;
const backgroundOperations = new Set<Promise<void>>();
interface PreviewAccessUnit {
  data: Uint8Array;
  timestamp: number;
  duration: number;
  codedWidth: number;
  codedHeight: number;
  fps: number;
  revision: number;
}

const cache = new RamPreviewCache<PreviewAccessUnit>(128 * 1024 * 1024);
let previewContentRevision = 0;
let encoderSession = 0;
let previewEncodeSequence = 0;
let encoderSize = "";
const previewEncodeTickets = new Map<number, { key: string; revision: number; timestamp: number; fps: number }>();
const decodedPreviewQueue = new DecodedPreviewQueue<VideoFrame>(
  3,
  (frame) => frame.displayWidth * frame.displayHeight * 4,
  32 * 1024 * 1024,
);
let ramPreviewEnabled = true;
let requestedPreviewMaxBytes = 128 * 1024 * 1024;
const WORKER_MEMORY_BUDGET = 384 * 1024 * 1024;
let memoryPreviewScale = 1;

let canvas: OffscreenCanvas | null = null;
let graphics: ThreeRendererCore | null = null;
let sceneCore: ThreeSceneCore | null = null;
let transformHandles: ThreeTransformHandles | null = null;
let cameraHandles: ThreeCameraHandles | null = null;
let timelineParkingRoot: THREE.Group | null = null;
let transformHandleClipId: string | undefined;
let cameraHandlesVisible = false;
let width = 1280;
let height = 720;
let dpr = 1;
let encoder: VideoEncoder | null = null;
let recoveringGraphics = false;
let previewFps = 30;
let lastTimelineTime = 0;
let previewFocusClipId: string | undefined;
let previewView: PreviewView = "camera";
let lastRendererStatsAt = -Infinity;
let playbackActive = false;
let previewRenderRevision = 0;
let appliedPreviewRenderRevision = 0;
let cacheStatusTimer = 0;
let lastCacheStatus = "";
let lastMediaBufferStatus = "";
let sceneSettings: SceneSettings = {
  background: {
    color: 0xffffff,
    alpha: 1,
    fogEnabled: false,
    fogColor: 0xffffff,
    fogNear: 5,
    fogFar: 30,
    environmentIntensity: 1,
    environmentRotation: 0,
    backgroundBlurriness: 0,
  },
  camera: {
    id: "camera-1",
    name: "Camera 1",
    projection: "orthographic",
    position: [0, 0, 10],
    target: [0, 0, 0],
    near: 0.01,
    far: 1_000,
    fov: 50,
    zoom: 1,
    orthographicHeight: 9,
  },
  renderer: {
    previewScale: 1,
    toneMapping: "aces",
    exposure: 1,
    outputBuffer: "uint8",
    antialias: true,
    samples: 2,
    shadows: true,
    shadowType: "pcf",
    transparentBackground: false,
    postProcessing: false,
    fxaa: false,
    bloomStrength: 0,
    bloomRadius: 0.25,
    bloomThreshold: 0.8,
    gtaoEnabled: false,
    gtaoRadius: 0.25,
    gtaoThickness: 1,
    gtaoScale: 1,
    gtaoSamples: 16,
    depthOfFieldEnabled: false,
    depthOfFieldFocusDistance: 10,
    depthOfFieldFocalLength: 1,
    depthOfFieldBokehScale: 1,
    motionBlurEnabled: false,
    motionBlurSamples: 12,
  },
  lights: [
    { id: "ambient", kind: "ambient", color: 0xffffff, intensity: 1.2, position: [0, 0, 0] },
    {
      id: "key",
      kind: "directional",
      color: 0xffffff,
      intensity: 2.5,
      position: [4, 6, 8],
      target: [0, 0, 0],
      castShadow: true,
    },
  ],
};

interface MediaRuntime {
  input: Input;
  initInput?: Input;
  videoSink?: VideoSampleSink;
  audioSink?: AudioSampleSink;
  duration: number;
  width?: number;
  height?: number;
  codec?: string;
  hasAudio: boolean;
}

function createMediaInput(source: {
  mediaSource: import("mediabunny").BlobSource;
  initMediaSource?: import("mediabunny").BlobSource;
}) {
  const initInput = source.initMediaSource
    ? new Input({ formats: ALL_FORMATS, source: source.initMediaSource })
    : undefined;
  return {
    input: new Input({ formats: ALL_FORMATS, source: source.mediaSource, ...(initInput ? { initInput } : {}) }),
    initInput,
  };
}

function disposeMediaRuntime(runtime: MediaRuntime) {
  runtime.input.dispose();
  runtime.initInput?.dispose();
}

interface VideoSurface {
  assetId: string;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicNodeMaterial>;
  texture: THREE.VideoFrameTexture;
  frame: VideoFrame | null;
  timestamp: number;
  requestedTime: number;
  aspect: number;
  effectSignature: string;
  cropSignature: string;
  playbackCursor?: SequentialSampleCursor<VideoSample>;
}

interface ImageRuntime {
  fullResolution: boolean;
  bitmap: ImageBitmap;
  bitmapFlipY: boolean;
  sourceTexture?: THREE.Texture;
  textures: Map<string, THREE.Texture>;
  width: number;
  height: number;
  codec: string;
}

interface ModelRuntime {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
  boneNames: string[];
  duration: number;
}

interface ModelBoneRuntime {
  bone: THREE.Bone;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
}

interface ModelSurface {
  assetId: string;
  root: THREE.Group;
  model: THREE.Group;
  mixer?: THREE.AnimationMixer;
  actions: Map<string, THREE.AnimationAction>;
  animationSignature: string;
  duration: number;
  bones: Map<string, ModelBoneRuntime>;
  objects: THREE.Object3D[];
  materials: Array<THREE.Material & { color?: THREE.Color }>;
  deformGeometries: ModelDeformGeometry[];
  deformSignature: string;
  appearanceClip?: RenderClip;
}

interface ModelDeformGeometry {
  geometry: THREE.BufferGeometry;
  position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
  basePositions: Float32Array;
}

interface ParticleSurface {
  root: THREE.Points;
  material: THREE.PointsNodeMaterial;
  signature: string;
  gpu: boolean;
  positions: THREE.BufferAttribute | THREE.StorageBufferAttribute;
  timeNode?: any;
  computeNode?: any;
}

interface ImageSurface {
  assetId: string;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicNodeMaterial>;
  texture: THREE.Texture;
  aspect: number;
  effectSignature: string;
  cropSignature: string;
}

interface CachedPreviewSurface {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  texture: THREE.VideoFrameTexture;
  frame: VideoFrame | null;
}

interface RenderFrameIndex {
  clips: RenderClip[];
  residentClips: RenderClip[];
  activeClips: RenderClip[];
  videoIds: Set<string>;
  imageIds: Set<string>;
  modelIds: Set<string>;
  particleIds: Set<string>;
  sceneObjectIds: Set<string>;
}

const mediaRuntimes = new Map<string, MediaRuntime>();
const thumbnailMediaRuntimes = new Map<string, MediaRuntime>();
const waveformMediaRuntimes = new Map<string, MediaRuntime>();
const imageRuntimes = new Map<string, ImageRuntime>();
const modelRuntimes = new Map<string, ModelRuntime>();
const videoSurfaces = new Map<string, VideoSurface>();
const imageSurfaces = new Map<string, ImageSurface>();
const modelSurfaces = new Map<string, ModelSurface>();
const particleSurfaces = new Map<string, ParticleSurface>();
const TIMELINE_THUMBNAIL_WEBP_QUALITY = 0.6;
const TIMELINE_THUMBNAIL_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const timelineThumbnailCache = new Map<string, { assetId: string; blob: Blob }>();
const timelineThumbnailAssetRevisions = new Map<string, number>();
const canceledThumbnailRequests = new Set<string>();
const audioWaveformCache = new Map<string, number[]>();
let timelineThumbnailCacheBytes = 0;
/** THREE-OPT: O(1) timeline root lookup replaces recursive Scene.getObjectByName scans. */
const timelineRoots = new Map<string, THREE.Object3D>();
const textCaret = new ThreeTextCaret();
let textCaretState: { clipId?: string; offset: number; visible: boolean } | undefined;
let lastTextCaretLocation: Extract<EngineResponse, { type: "text-caret-position" }> | undefined;

function syncTextCaret() {
  const root = textCaretState?.clipId ? timelineRoots.get(textCaretState.clipId) : undefined;
  textCaret.sync(
    root,
    textCaretState?.offset,
    Boolean(root && worldVisible(root) && !playbackActive && textCaretState?.visible),
  );
  if (!textCaretState?.clipId || !graphics) {
    lastTextCaretLocation = undefined;
    return;
  }
  const position = textCaret.screenPosition(graphics.previewCamera);
  if (
    lastTextCaretLocation?.clipId === textCaretState.clipId &&
    lastTextCaretLocation.offset === textCaretState.offset &&
    lastTextCaretLocation.position?.x === position?.x &&
    lastTextCaretLocation.position?.y === position?.y
  )
    return;
  lastTextCaretLocation = {
    type: "text-caret-position",
    clipId: textCaretState.clipId,
    offset: textCaretState.offset,
    position,
  };
  send(lastTextCaretLocation);
}
/** THREE-OPT: picking is high-frequency; retain Three.js math objects instead of allocating per pointer event. */
const previewRaycaster = new THREE.Raycaster();
const previewPointer = new THREE.Vector2();
const activePickRoots: THREE.Object3D[] = [];
const previewPickRoots: THREE.Object3D[] = [];
const activeHierarchyIds = new Set<string>();
/** THREE-OPT: worker rendering is serialized, so effect colors can share scratch storage. */
const modelTintScratch = new THREE.Color();
const modelEffectColorScratch = new THREE.Color();
/** THREE-OPT: keyframe grouping/sorting is immutable for the lifetime of a RenderClip snapshot. */
const clipKeyframeTrackCache = new WeakMap<object, Map<string, ClipKeyframe[]>>();
const sceneKeyframeTrackCache = new WeakMap<object, Map<string, SceneKeyframe[]>>();
const reportedVideoClips = new Set<string>();
const sceneClipSignatures = new Map<string, SceneObjectSpec>();
const sceneClipStructuralSignatures = new Map<string, string>();
const sceneObjectSignatureCache = new WeakMap<object, string>();
const renderTimeline = new Map<string, RenderClip>();
let renderTimelineArray: RenderClip[] = [];
let renderTimelineArrayDirty = true;
let timelineRevision = 0;
const standaloneObjects = new Map<string, SceneObjectSpec>();
const bufferedAssets = new Map<
  string,
  { kind: "media" | "image" | "model"; source: MediaFileSource; svg?: SvgAssetSpec }
>();
const mediaBuffer = new MediaBuffer(128 * 1024 * 1024, (assetId) => detachAssetInstances(assetId));
let reportedSceneObjectCount = -1;
let reportedImageObjectCount = -1;
let activeSceneObjectCount = 0;
let activeModelObjectCount = 0;
let activeParticleObjectCount = 0;
let cachedPreviewSurface: CachedPreviewSurface | null = null;
const presentedPreviewFrame = new PresentedPreviewFrame<VideoFrame>();
const cachedPreviewScene = new THREE.Scene();
const cachedPreviewCamera = new THREE.OrthographicCamera(-8, 8, 4.5, -4.5, 0.01, 100);
cachedPreviewCamera.position.z = 10;
let deferredPreviewFrames: VideoFrame[] = [];
const frameRetirement = new GpuFrameRetirement<VideoFrame>();
const previewPerformance = new PreviewPerformance();
const adaptivePreviewQuality = new AdaptivePreviewQuality();
let frameTiming: PreviewFrameTiming | undefined;
let latestGpuMs: number | undefined;
let gpuTimingPending = false;
let lastGpuTimingAt = -Infinity;
let frameTimingLastSubmitMs = 0;
let lastPreviewCaptureMs = 0;
let previewDecoder: VideoDecoder | null = null;
let previewDecoderSize = "";
let pendingPreviewDecode: ((frame: VideoFrame | null) => void) | null = null;
let previewDecodeFlushTimer = 0;

function closeVideoFrames(frames: VideoFrame[]) {
  for (const frame of frames) {
    try {
      frame.close();
    } catch {
      /* A decoder error may already have invalidated the frame. */
    }
  }
}

function deferPreviewFrameRelease(frames: VideoFrame[]) {
  deferredPreviewFrames.push(...frames);
}

function completePreviewPresentation(retiredFrames: VideoFrame[]) {
  const frames = [...deferredPreviewFrames, ...retiredFrames];
  deferredPreviewFrames = [];
  if (graphics) frameRetirement.retire(frames, submittedGpuWork(graphics.renderer));
  else closeVideoFrames(frames);
}

function resolveImageTexture(assetId: string, usage: "color" | "data" | "normal" | "background" | "environment") {
  const runtime = imageRuntimes.get(assetId);
  if (!runtime) return undefined;
  let texture = runtime.textures.get(usage);
  if (texture) return texture;
  const preserveHdr = usage === "background" || usage === "environment";
  texture = preserveHdr && runtime.sourceTexture ? runtime.sourceTexture.clone() : new THREE.Texture(runtime.bitmap);
  if (!(preserveHdr && runtime.sourceTexture)) texture.flipY = runtime.bitmapFlipY;
  texture.colorSpace =
    usage === "color" || usage === "background" || usage === "environment" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (usage === "background" || usage === "environment") texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.needsUpdate = true;
  runtime.textures.set(usage, texture);
  return texture;
}

function previewFrameKey(time: number, fps = previewFps) {
  return `${previewContentRevision}:${fps}:${canvas?.width ?? 0}x${canvas?.height ?? 0}:${Math.max(0, Math.floor(time * fps + 1e-6))}`;
}

function invalidatePreviewCache() {
  previewContentRevision++;
  lastPreviewCaptureMs = 0;
  cache.clear();
  decodedPreviewQueue.clear();
  previewEncodeTickets.clear();
  presentedPreviewFrame.clear();
}

function send(message: EngineResponse, transfer: Transferable[] = []) {
  channelPort?.postMessage({ ...message, generation: projectGeneration }, transfer);
}

const pluginRuntime = new RendererPluginRuntime({
  context: () =>
    graphics ? { renderer: graphics.renderer, scene: graphics.scene, camera: graphics.camera } : undefined,
  requestRender: () => {
    invalidatePreviewCache();
    if (!playbackActive) scheduleStoppedPreview();
  },
  state: (plugin) => send({ type: "plugin-state", plugin }),
});

function flushCacheStatus() {
  if (cacheStatusTimer) worker.clearTimeout(cacheStatusTimer);
  cacheStatusTimer = 0;
  const signature = `${cache.usedBytes}:${cache.maxBytes}:${cache.size}`;
  if (signature === lastCacheStatus) return;
  lastCacheStatus = signature;
  send({ type: "cache", usedBytes: cache.usedBytes, maxBytes: cache.maxBytes, entries: cache.size });
}

function rebalanceMemory(state = mediaBuffer.state()) {
  const waveformBytes = [...audioWaveformCache.values()].reduce((bytes, peaks) => bytes + peaks.length * 8, 0);
  const gpuBytes = OwnedResources.gpuBytes;
  // Reserve space for swap chains, shadow maps and opaque codec/driver overhead.
  const decodedBytes =
    decodedPreviewQueue.usedBytes +
    presentedPreviewFrame.usedBytes +
    (cachedPreviewSurface?.frame
      ? cachedPreviewSurface.frame.displayWidth * cachedPreviewSurface.frame.displayHeight * 4
      : 0);
  const otherBytes =
    state.usedBytes + gpuBytes + decodedBytes + timelineThumbnailCacheBytes + waveformBytes + 64 * 1024 * 1024;
  cache.setMaxBytes(Math.max(0, Math.min(requestedPreviewMaxBytes, WORKER_MEMORY_BUDGET - otherBytes)));
  if (!fullResolutionImages) {
    // Estimate full-resolution target cost to avoid oscillating as targets resize.
    const projectedGpuBytes = gpuBytes / (memoryPreviewScale * memoryPreviewScale);
    const availableGpuBytes = Math.max(8 * 1024 * 1024, 128 * 1024 * 1024 - state.usedBytes);
    const desiredScale = Math.min(
      1,
      Math.sqrt(availableGpuBytes / Math.max(1, projectedGpuBytes)),
      Math.sqrt((128 * 1024 * 1024) / Math.max(1, state.usedBytes)),
    );
    memoryPreviewScale = Math.max(0.25, Math.min(desiredScale, memoryPreviewScale + 0.05));
    graphics?.setMemoryPressure(memoryPreviewScale);
  }
  return {
    totalEstimatedBytes: otherBytes + cache.usedBytes,
    totalBudgetBytes: WORKER_MEMORY_BUDGET,
    renderTargetBytes: gpuBytes,
  };
}

function cacheStatus(immediate = false) {
  rebalanceMemory();
  if (immediate) {
    flushCacheStatus();
    return;
  }
  if (!cacheStatusTimer) cacheStatusTimer = worker.setTimeout(flushCacheStatus, 250);
}

async function initialize(message: Extract<EngineRequest, { type: "init" }>) {
  if (message.mediaBufferMaxBytes) mediaBuffer.setMaxBytes(message.mediaBufferMaxBytes);
  if (message.previewCache) {
    ramPreviewEnabled = message.previewCache.enabled;
    requestedPreviewMaxBytes = Math.max(0, message.previewCache.maxBytes);
    rebalanceMemory();
  }
  await replaceCanvas(message.canvas, message.width, message.height, message.dpr);
  if (!graphics) throw new Error("Three.js scene is not initialized");
  send({
    type: "ready",
    backend: graphics.backend,
    mediaBunnyReady: true,
    cameraProjection: sceneSettings.camera.projection,
  });
  cacheStatus(true);
  sendMediaBufferState();
}

async function replaceCanvas(nextCanvas: OffscreenCanvas, nextWidth: number, nextHeight: number, nextDpr: number) {
  await frameRetirement.drain();
  if (graphics) await submittedGpuWork(graphics.renderer);
  decodedPreviewQueue.clear();
  resetPreviewDecoder();
  for (const id of [...videoSurfaces.keys()]) removeVideoSurface(id);
  for (const id of [...imageSurfaces.keys()]) removeImageSurface(id);
  for (const id of [...modelSurfaces.keys()]) removeModelSurface(id);
  for (const id of [...particleSurfaces.keys()]) removeParticleSurface(id);
  if (cachedPreviewSurface) {
    cachedPreviewSurface.frame?.close();
    cachedPreviewSurface.texture.dispose();
    cachedPreviewSurface.mesh.geometry.dispose();
    cachedPreviewSurface.mesh.material.dispose();
    cachedPreviewSurface = null;
  }
  textCaret.sync();
  sceneCore?.dispose();
  transformHandles?.dispose();
  transformHandles = null;
  cameraHandles?.dispose();
  cameraHandles = null;
  timelineParkingRoot = null;
  await frameRetirement.drain();
  await graphics?.dispose();
  closeVideoFrames(deferredPreviewFrames);
  deferredPreviewFrames = [];
  encoder?.close();
  encoder = null;
  canvas = nextCanvas;
  width = Math.max(1, nextWidth);
  height = Math.max(1, nextHeight);
  dpr = nextDpr;
  graphics = await ThreeRendererCore.create(canvas, width, height, dpr, sceneSettings, {
    onError: (message) => send({ type: "error", message: `GPU: ${message}` }),
    onDeviceLost: (message) => {
      send({ type: "error", message: `${message} — rendererを復旧します` });
      void recoverRenderer();
    },
    resolveTexture: (assetId, usage) => resolveImageTexture(assetId, usage),
  });
  sceneCore = new ThreeSceneCore(graphics.scene, (assetId, usage) => resolveImageTexture(assetId, usage));
  transformHandles = new ThreeTransformHandles(graphics.previewOverlayScene);
  cameraHandles = new ThreeCameraHandles(graphics.scene);
  timelineParkingRoot = new THREE.Group();
  timelineParkingRoot.name = "editor:timeline-parking";
  timelineParkingRoot.position.set(1_000_000, 1_000_000, 1_000_000);
  timelineParkingRoot.visible = false;
  graphics.scene.add(timelineParkingRoot);
  sceneClipSignatures.clear();
  sceneClipStructuralSignatures.clear();
  timelineRoots.clear();
  reportedSceneObjectCount = -1;
  reportedImageObjectCount = -1;
  activeSceneObjectCount = 0;
  activeModelObjectCount = 0;
  activeParticleObjectCount = 0;
  for (const object of standaloneObjects.values()) await sceneCore.upsert(object);
  invalidatePreviewCache();
  setupEncoder();
}

async function recoverRenderer() {
  if (recoveringGraphics || !canvas) return;
  recoveringGraphics = true;
  try {
    await replaceCanvas(canvas, width, height, dpr);
    if (!graphics) throw new Error("renderer recreation failed");
    send({
      type: "ready",
      backend: graphics.backend,
      mediaBunnyReady: true,
      cameraProjection: sceneSettings.camera.projection,
    });
    await render(lastTimelineTime, false, "realtime", previewFps);
  } catch (error) {
    send({
      type: "error",
      message: `GPU rendererの復旧に失敗しました: ${error instanceof Error ? error.message : String(error)}`,
    });
  } finally {
    recoveringGraphics = false;
  }
}

function setupEncoder() {
  const generation = projectGeneration;
  const session = ++encoderSession;
  previewEncodeTickets.clear();
  if (!ramPreviewEnabled || !("VideoEncoder" in worker) || !canvas) return;
  const codedWidth = Math.max(2, Math.floor(canvas.width / 2) * 2);
  const codedHeight = Math.max(2, Math.floor(canvas.height / 2) * 2);
  encoderSize = `${canvas.width}x${canvas.height}`;
  try {
    encoder = new VideoEncoder({
      output(chunk) {
        const ticket = previewEncodeTickets.get(chunk.timestamp);
        if (generation !== projectGeneration || session !== encoderSession || !ticket) return;
        previewEncodeTickets.delete(chunk.timestamp);
        if (ticket.revision !== previewContentRevision) return;
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        cache.set(ticket.key, {
          data: bytes,
          timestamp: ticket.timestamp,
          duration: Math.round(1_000_000 / ticket.fps),
          codedWidth,
          codedHeight,
          fps: ticket.fps,
          revision: ticket.revision,
        });
        cacheStatus();
      },
      error() {
        if (session === encoderSession) {
          encoder = null;
          previewEncodeTickets.clear();
        }
      },
    });
    const configuration: VideoEncoderConfig = {
      codec: "avc1.42001f",
      width: codedWidth,
      height: codedHeight,
      bitrate: 3_000_000,
      framerate: previewFps,
      avc: { format: "annexb" },
      hardwareAcceleration: "prefer-hardware",
    };
    try {
      encoder.configure(configuration);
    } catch {
      encoder.configure({ ...configuration, hardwareAcceleration: "no-preference" });
    }
  } catch {
    try {
      encoder?.close();
    } catch {
      /* Configuration may already have closed it. */
    }
    encoder = null;
  }
}

function encodePreviewFrame(source: VideoFrame, time: number, fps: number) {
  if (encoderSize !== `${source.displayWidth}x${source.displayHeight}`) {
    encoder?.close();
    encoder = null;
    setupEncoder();
  }
  if (!encoder || encoder.encodeQueueSize >= 1 || previewEncodeTickets.size >= 2) return false;
  const key = previewFrameKey(time, fps);
  if (cache.get(key) || [...previewEncodeTickets.values()].some((ticket) => ticket.key === key)) return false;
  const timestamp = ++previewEncodeSequence * 100_000;
  let frame: VideoFrame | undefined;
  try {
    frame = new VideoFrame(source, { timestamp, duration: Math.round(1_000_000 / fps) });
    previewEncodeTickets.set(timestamp, {
      key,
      revision: previewContentRevision,
      timestamp: Math.round(time * 1_000_000),
      fps,
    });
    encoder.encode(frame, { keyFrame: true });
    return true;
  } catch {
    previewEncodeTickets.delete(timestamp);
    return false;
  } finally {
    frame?.close();
  }
}

function ensureCachedPreviewSurface() {
  if (cachedPreviewSurface) return cachedPreviewSurface;
  const texture = new THREE.VideoFrameTexture();
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(16, 9), material);
  mesh.position.z = 9;
  mesh.renderOrder = 100_000;
  cachedPreviewScene.add(mesh);
  cachedPreviewSurface = { mesh, texture, frame: null };
  return cachedPreviewSurface;
}

async function decodeCachedFrame(unit: PreviewAccessUnit) {
  if (!("VideoDecoder" in worker)) return null;
  const size = `${unit.codedWidth}x${unit.codedHeight}`;
  if (!previewDecoder || previewDecoder.state === "closed" || previewDecoderSize !== size) {
    resetPreviewDecoder();
    previewDecoderSize = size;
    previewDecoder = new VideoDecoder({
      output(frame) {
        if (previewDecodeFlushTimer) worker.clearTimeout(previewDecodeFlushTimer);
        previewDecodeFlushTimer = 0;
        const resolve = pendingPreviewDecode;
        pendingPreviewDecode = null;
        if (resolve) resolve(frame);
        else frame.close();
      },
      error() {
        if (previewDecodeFlushTimer) worker.clearTimeout(previewDecodeFlushTimer);
        previewDecodeFlushTimer = 0;
        const resolve = pendingPreviewDecode;
        pendingPreviewDecode = null;
        previewDecoder = null;
        resolve?.(null);
      },
    });
    const configuration: VideoDecoderConfig = {
      codec: "avc1.42001f",
      codedWidth: unit.codedWidth,
      codedHeight: unit.codedHeight,
      hardwareAcceleration: "prefer-hardware",
    };
    try {
      previewDecoder.configure(configuration);
    } catch {
      previewDecoder.configure({ ...configuration, hardwareAcceleration: "no-preference" });
    }
  }
  return new Promise<VideoFrame | null>((resolve) => {
    try {
      pendingPreviewDecode = resolve;
      previewDecoder!.decode(
        new EncodedVideoChunk({ type: "key", timestamp: unit.timestamp, duration: unit.duration, data: unit.data }),
      );
      // Most decoders emit without flush. Give them that fast path and only
      // flush isolated keyframes as a compatibility fallback.
      previewDecodeFlushTimer = worker.setTimeout(() => {
        previewDecodeFlushTimer = 0;
        if (pendingPreviewDecode !== resolve || !previewDecoder) return;
        void previewDecoder
          .flush()
          .then(() => {
            if (pendingPreviewDecode === resolve) {
              pendingPreviewDecode = null;
              resolve(null);
            }
          })
          .catch(() => {
            if (pendingPreviewDecode === resolve) {
              pendingPreviewDecode = null;
              resetPreviewDecoder();
              resolve(null);
            }
          });
      }, 4);
    } catch {
      pendingPreviewDecode = null;
      resetPreviewDecoder();
      resolve(null);
    }
  });
}

function resetPreviewDecoder() {
  if (previewDecodeFlushTimer) worker.clearTimeout(previewDecodeFlushTimer);
  previewDecodeFlushTimer = 0;
  const resolve = pendingPreviewDecode;
  pendingPreviewDecode = null;
  resolve?.(null);
  try {
    previewDecoder?.close();
  } catch {
    /* Decoder may already be closed by an error. */
  }
  previewDecoder = null;
  previewDecoderSize = "";
}

async function renderCachedPreview(time: number, fps: number, isCurrent: () => boolean = () => true) {
  if (!graphics || !ramPreviewEnabled) return false;
  const cachedDecodeStartedAt = performance.now();
  const key = previewFrameKey(time, fps);
  const presented = presentedPreviewFrame.clone(key, time);
  const unit = presented ? null : cache.get(key);
  if (!presented && !unit) return false;
  const frame = presented ?? (await decodedPreviewQueue.take(key, () => decodeCachedFrame(unit!)));
  if (!frame) return false;
  if (!isCurrent()) {
    frame.close();
    return false;
  }
  const surface = ensureCachedPreviewSurface();
  const retired = surface.frame;
  surface.frame = frame;
  surface.texture.setFrame(frame);
  surface.mesh.visible = true;
  try {
    await frameRetirement.waitForSlot();
    if (!isCurrent()) return false;
    const startedAt = performance.now();
    graphics.renderCached(cachedPreviewScene, cachedPreviewCamera);
    if (frameTiming) {
      frameTiming.submitMs = performance.now() - startedAt;
      frameTiming.decodeMs = startedAt - cachedDecodeStartedAt;
    }
    for (let offset = 1; offset <= 2; offset++) {
      const nextKey = previewFrameKey((Math.floor(time * fps + 1e-6) + offset) / fps, fps);
      const next = cache.get(nextKey);
      if (next) decodedPreviewQueue.prefetch(nextKey, () => decodeCachedFrame(next));
    }
  } finally {
    completePreviewPresentation(retired ? [retired] : []);
  }
  return true;
}

function removeVideoSurface(id: string) {
  const surface = videoSurfaces.get(id);
  if (!surface) return;
  if (mediaBuffer.releaseInstance(surface.assetId, `three-video-surface:${id}`)) return;
  disposeVideoSurface(id, surface);
}

function disposeVideoSurface(id: string, surface: VideoSurface) {
  surface.playbackCursor?.close();
  if (surface.frame) deferPreviewFrameRelease([surface.frame]);
  surface.frame = null;
  surface.texture.dispose();
  surface.mesh.geometry.dispose();
  surface.mesh.material.dispose();
  surface.mesh.removeFromParent();
  videoSurfaces.delete(id);
  if (timelineRoots.get(id) === surface.mesh) timelineRoots.delete(id);
}

function fittedPlaneSize(aspect: number) {
  const maxWidth = 15.4;
  const maxHeight = 8.6;
  return aspect >= maxWidth / maxHeight
    ? { width: maxWidth, height: maxWidth / aspect }
    : { width: maxHeight * aspect, height: maxHeight };
}

function visualEffectSignature(clip: RenderClip) {
  return JSON.stringify([
    isNeutralColorGrading(clip.colorGrading) ? null : true,
    shaderEffectStructure(
      clip.effects.filter(
        (effect) => effect.kind !== "transform" && (effect.kind !== "opacity" || effect.filterRegion),
      ),
    ),
    maskStructure(clip.masks),
    clip.propertyActionOrder,
  ]);
}

function applyColorGrading(input: any, grading: RenderClip["colorGrading"], bindings: EffectColorBindings) {
  if (isNeutralColorGrading(grading)) return input;
  const scalar = (key: string) => bindings.resolveGrading(grading, key);
  const temperature = scalar("temperature").div(100).clamp(-1, 1);
  const tint = scalar("tint").div(100).clamp(-1, 1);
  const lift = vec3(scalar("liftRed"), scalar("liftGreen"), scalar("liftBlue")).mul(0.002);
  const gamma = vec3(
    float(1).div(scalar("gammaRed").div(100).add(1).max(0.1)),
    float(1).div(scalar("gammaGreen").div(100).add(1).max(0.1)),
    float(1).div(scalar("gammaBlue").div(100).add(1).max(0.1)),
  );
  const gain = vec3(scalar("gainRed"), scalar("gainGreen"), scalar("gainBlue")).div(100).add(1).max(0);
  let rgb = input
    .mul(pow(2, scalar("exposure").clamp(-10, 10)))
    .mul(
      vec3(
        float(1).add(temperature.mul(0.18)).add(tint.mul(0.04)),
        float(1).sub(tint.mul(0.1)),
        float(1).sub(temperature.mul(0.18)).add(tint.mul(0.04)),
      ),
    )
    .add(lift);
  rgb = pow(max(rgb, vec3(0)), gamma).mul(gain);
  rgb = rgb.sub(0.5).mul(scalar("contrast").div(100).add(1).max(0)).add(0.5);
  const luma = luminance(rgb);
  rgb = rgb
    .add(
      float(1)
        .sub(smoothstep(0.05, 0.55, luma))
        .mul(scalar("shadows").mul(0.0028)),
    )
    .add(smoothstep(0.45, 0.95, luma).mul(scalar("highlights").mul(0.0028)))
    .add(
      float(1)
        .sub(smoothstep(0, 0.22, luma))
        .mul(scalar("blacks").mul(0.0018)),
    )
    .add(smoothstep(0.78, 1, luma).mul(scalar("whites").mul(0.0018)));
  rgb = saturation(rgb, scalar("saturation").div(100).add(1).max(0));
  const channelMax = max(rgb.r, max(rgb.g, rgb.b));
  const channelMin = min(rgb.r, min(rgb.g, rgb.b));
  rgb = saturation(
    rgb,
    max(
      0,
      float(1).add(
        scalar("vibrance")
          .div(100)
          .mul(float(1).sub(channelMax.sub(channelMin))),
      ),
    ),
  );
  rgb = hue(rgb, scalar("hue").mul(Math.PI / 180));
  const fade = scalar("fade").div(100).clamp(0, 1);
  return max(rgb.mul(float(1).sub(fade.mul(0.16))).add(vec3(fade.mul(0.12))), vec3(0));
}

function createVisualMaterial(texture: THREE.Texture, clip: RenderClip) {
  const resources = new OwnedResources();
  try {
    const filterMasks = createFilterRegionNodeCache();
    const activeEffects = clip.effects.filter(isShaderEffect);
    const effectColors = new EffectColorBindings();
    const activeMasks = clip.masks.filter((mask) => mask.enabled);
    const alphaMasked =
      texture.userData.gfxSourceAlpha === true || activeMasks.length > 0 || activeEffects.some(clipEffectChangesAlpha);
    const hasFragmentEffects = activeEffects.some(
      (effect) =>
        effect.kind !== "transform" &&
        effect.kind !== "meshDeform" &&
        (effect.kind !== "opacity" || Boolean(effect.filterRegion)),
    );
    if (isNeutralColorGrading(clip.colorGrading) && !activeMasks.length && !hasFragmentEffects) {
      const material = new THREE.MeshBasicNodeMaterial({
        map: texture,
        transparent: alphaMasked || clip.opacity < 100,
        depthTest: true,
        depthWrite: !alphaMasked && clip.opacity >= 100,
        toneMapped: false,
      });
      const opacityNode = uniform(resolveVisualOpacity(clip.opacity, clip.effects));
      material.opacityNode = opacityNode;
      material.userData.gfxOpacityNode = opacityNode;
      material.userData.gfxAlphaMasked = alphaMasked;
      material.userData.gfxEffectColors = effectColors;
      material.positionNode = meshDeformedPosition(activeEffects, filterMasks, effectColors);
      return material;
    }
    const sampleTexture = (coordinates: any) => {
      const node: any = textureNode(texture, coordinates);
      // An explicit UV node disables TextureNode's transform matrix by default.
      // Re-enable it so offset/repeat changes made by crop reach every sample.
      node.setUpdateMatrix(true);
      return node;
    };
    const sampled: any = sampleTexture(uv());
    let outputColor: any = vec4(sampled.rgb, sampled.a);
    const applyEffects = () => {
      const sourceSize: any = textureSize(textureNode(texture));
      outputColor = applyClipEffectNodes({
        resources,
        sample: sampleTexture,
        effects: activeEffects,
        filterMasks,
        texel: vec2(float(1).div(sourceSize.x), float(1).div(sourceSize.y)),
        input: outputColor,
        resolveColor: effectColors.resolve,
        resolveScalar: effectColors.resolveScalar,
        resolveRegion: effectColors.resolveRegion,
      });
    };
    const applyMasks = () => {
      outputColor = applyClipMaskNodes(
        outputColor,
        activeMasks,
        uv(),
        (assetId, coordinates) => {
          const maskTexture = resolveImageTexture(assetId, "data");
          if (!maskTexture) return undefined;
          const node: any = textureNode(maskTexture, coordinates);
          node.setUpdateMatrix(true);
          return node;
        },
        effectColors.resolveMask,
      );
    };
    const order = clip.propertyActionOrder ?? ["colorGrading", "effects", "masks"];
    for (const action of order) {
      if (action === "colorGrading")
        outputColor = vec4(applyColorGrading(outputColor.rgb, clip.colorGrading, effectColors), outputColor.a);
      else if (action === "effects") applyEffects();
      else if (action === "masks") applyMasks();
    }
    const material = new THREE.MeshBasicNodeMaterial({
      transparent: alphaMasked || clip.opacity < 100,
      depthTest: true,
      depthWrite: !alphaMasked && clip.opacity >= 100,
      toneMapped: false,
    });
    const opacityNode = uniform(resolveVisualOpacity(clip.opacity, clip.effects));
    material.opacityNode = opacityNode;
    material.userData.gfxOpacityNode = opacityNode;
    material.userData.gfxAlphaMasked = alphaMasked;
    material.userData.gfxEffectColors = effectColors;
    material.addEventListener("dispose", resources.dispose);
    material.colorNode = outputColor;
    material.positionNode = meshDeformedPosition(activeEffects, filterMasks, effectColors);
    return material;
  } catch (error) {
    resources.dispose();
    throw error;
  }
}

function meshDeformedPosition(
  effects: readonly ClipEffect[],
  filterMasks = createFilterRegionNodeCache(),
  bindings = new EffectColorBindings(),
) {
  let displaced: any = positionLocal;
  let active = false;
  for (const effect of effects) {
    if (!effect.enabled || isNeutralClipEffect(effect) || effect.kind !== "meshDeform") continue;
    active = true;
    const angle = bindings.resolveScalar(effect, "angle", 0).mul(Math.PI / 180);
    const coordinate = displaced.x.mul(angle.cos()).add(displaced.y.mul(angle.sin()));
    const wave = sin(
      coordinate
        .mul(bindings.resolveScalar(effect, "frequency", 2).max(0))
        .add(bindings.resolveScalar(effect, "phase", 0).mul(Math.PI / 180)),
    ).mul(bindings.resolveScalar(effect, "amount", 25).div(100));
    const regionMask = effect.filterRegion ? bindings.resolveRegion(effect, true) : float(1);
    displaced = displaced.add(vec3(angle.sin().negate(), angle.cos(), 0).mul(wave).mul(regionMask));
  }
  return active ? displaced : null;
}

function needsDenseVisualGeometry(clip: RenderClip) {
  return clip.effects.some((effect) => effect.enabled && effect.kind === "meshDeform" && !isNeutralClipEffect(effect));
}

function createVisualPlaneGeometry(width: number, height: number, clip: RenderClip, offsetX = 0, offsetY = 0) {
  const dense = needsDenseVisualGeometry(clip);
  const geometry = new THREE.PlaneGeometry(width, height, dense ? 48 : 1, dense ? 27 : 1);
  if (offsetX || offsetY) geometry.translate(offsetX, offsetY, 0);
  geometry.userData.gfxDenseVisualGeometry = dense;
  return geometry;
}

function refreshVisualMaterial(surface: VideoSurface | ImageSurface, clip: RenderClip) {
  const dense = needsDenseVisualGeometry(clip);
  if (surface.mesh.geometry.userData.gfxDenseVisualGeometry !== dense) {
    const previousGeometry = surface.mesh.geometry;
    const fitted = fittedPlaneSize(surface.aspect);
    surface.mesh.geometry = createVisualPlaneGeometry(fitted.width, fitted.height, clip);
    previousGeometry.dispose();
    surface.cropSignature = "";
  }
  const signature = visualEffectSignature(clip);
  if (surface.effectSignature === signature) {
    (surface.mesh.material.userData.gfxEffectColors as EffectColorBindings | undefined)?.update(
      clip.effects,
      clip.masks,
      clip.colorGrading,
    );
    return;
  }
  const previous = surface.mesh.material;
  surface.mesh.material = createVisualMaterial(surface.texture, clip);
  surface.effectSignature = signature;
  previous.dispose();
}

function ensureVideoSurface(clip: RenderClip, aspect: number) {
  let surface = videoSurfaces.get(clip.id);
  if (surface && surface.assetId !== clip.assetId) {
    removeVideoSurface(clip.id);
    surface = undefined;
  }
  if (!surface) {
    const assetId = clip.assetId!;
    surface = mediaBuffer.instantiateSync<VideoSurface>(
      assetId,
      `three-video-surface:${clip.id}`,
      () => {
        const texture = new THREE.VideoFrameTexture();
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.generateMipmaps = false;
        const material = createVisualMaterial(texture, clip);
        const fitted = fittedPlaneSize(aspect);
        const mesh = new THREE.Mesh(createVisualPlaneGeometry(fitted.width, fitted.height, clip), material);
        mesh.name = `media:${clip.id}`;
        mesh.position.z = 2;
        mesh.renderOrder = 0;
        graphics?.scene.add(mesh);
        timelineRoots.set(clip.id, mesh);
        return {
          assetId,
          mesh,
          texture,
          frame: null,
          timestamp: -Infinity,
          requestedTime: -Infinity,
          aspect,
          effectSignature: visualEffectSignature(clip),
          cropSignature: "",
        };
      },
      (value) => disposeVideoSurface(clip.id, value),
    );
    videoSurfaces.set(clip.id, surface);
  } else if (Math.abs(surface.aspect - aspect) > 0.001) {
    surface.mesh.geometry.dispose();
    const fitted = fittedPlaneSize(aspect);
    surface.mesh.geometry = createVisualPlaneGeometry(fitted.width, fitted.height, clip);
    surface.aspect = aspect;
    surface.cropSignature = "";
  }
  refreshVisualMaterial(surface, clip);
  return surface;
}

function applyVisualTransform(mesh: THREE.Object3D, material: THREE.Material, clip: RenderClip) {
  let positionX = clip.positionX / 100;
  let positionY = -clip.positionY / 100;
  let scaleX = ((clip.scale / 100) * clip.scaleX) / 100;
  let scaleY = ((clip.scale / 100) * clip.scaleY) / 100;
  let rotation = -THREE.MathUtils.degToRad(clip.rotation);
  for (const effect of clip.effects) {
    if (!effect.enabled || isNeutralClipEffect(effect)) continue;
    if (effect.kind === "transform") {
      if (effect.filterRegion) continue;
      const localX = (effect.params.x ?? 0) / 100;
      const localY = -(effect.params.y ?? 0) / 100;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      positionX += (cos * localX - sin * localY) * scaleX;
      positionY += (sin * localX + cos * localY) * scaleY;
      const effectScale = (effect.params.scale ?? 100) / 100;
      scaleX *= effectScale;
      scaleY *= effectScale;
      rotation -= THREE.MathUtils.degToRad(effect.params.rotation ?? 0);
    }
  }
  mesh.position.set(positionX, positionY, clip.positionZ / 100);
  mesh.rotation.z = rotation;
  mesh.scale.set(Math.max(0.001, scaleX), Math.max(0.001, scaleY), 1);
  mesh.renderOrder = 0;
  mesh.frustumCulled = !clip.effects.some(
    (effect) => effect.enabled && !isNeutralClipEffect(effect) && effect.kind === "meshDeform",
  );
  const opacity = updateVisualOpacityControl(material, resolveVisualOpacity(clip.opacity, clip.effects));
  material.transparent = Boolean(material.userData.gfxAlphaMasked) || material.opacity < 1;
  material.depthWrite = !material.userData.gfxAlphaMasked && material.opacity >= 1;
}

function applyTextureCrop(
  surface: VideoSurface | ImageSurface,
  clip: RenderClip,
  sourceWidth: number,
  sourceHeight: number,
) {
  const width = Math.max(1, sourceWidth);
  const height = Math.max(1, sourceHeight);
  const fitted = fittedPlaneSize(surface.aspect);
  const crop = croppedPlaneGeometry(width, height, fitted.width, fitted.height, {
    left: clip.cropLeft,
    right: clip.cropRight,
    top: clip.cropTop,
    bottom: clip.cropBottom,
  });
  const { left, right, top, bottom } = crop;
  const signature = `${width}:${height}:${left}:${right}:${top}:${bottom}`;
  // THREE-OPT: avoid replacing geometry or invalidating Texture.matrix when crop is unchanged.
  if (surface.cropSignature === signature) return;
  const previousGeometry = surface.mesh.geometry;
  surface.mesh.geometry = createVisualPlaneGeometry(crop.width, crop.height, clip, crop.offsetX, crop.offsetY);
  previousGeometry.dispose();
  surface.texture.offset.set(left / width, bottom / height);
  surface.texture.repeat.set(crop.repeatX, crop.repeatY);
  surface.cropSignature = signature;
}

async function decodeVideoSurfaceSample(
  surface: VideoSurface,
  runtime: MediaRuntime,
  requestedTime: number,
  sequential: boolean,
) {
  if (!runtime.videoSink) return null;
  if (!sequential) {
    surface.playbackCursor?.close();
    surface.playbackCursor = undefined;
    return runtime.videoSink.getSample(requestedTime);
  }
  surface.playbackCursor ??= new SequentialSampleCursor<VideoSample>((startTimestamp) =>
    runtime.videoSink!.samples(startTimestamp)[Symbol.asyncIterator](),
  );
  return surface.playbackCursor.sampleAt(requestedTime);
}

function closeVideoSampleCursors() {
  for (const surface of videoSurfaces.values()) {
    surface.playbackCursor?.close();
    surface.playbackCursor = undefined;
  }
}

async function updateVideoSurfaces(
  time: number,
  frame: RenderFrameIndex,
  mode: "seek" | "playback" | "export" = "seek",
  isCurrent: () => boolean = () => true,
) {
  const retiredFrames: VideoFrame[] = [];
  const samplesToClose: Array<Awaited<ReturnType<VideoSampleSink["getSample"]>>> = [];
  const readyClipIds: Array<{ clipId: string; timestamp: number }> = [];
  for (const id of videoSurfaces.keys()) if (!frame.videoIds.has(id)) removeVideoSurface(id);

  // Keep a short look-ahead window resident instead of retaining a decoded
  // frame and GPU texture for every video in the project. Active requests are
  // grouped by asset: independent decoders run concurrently while requests
  // against the same MediaBunny sink remain ordered.
  const activeIds = new Set(frame.activeClips.map((clip) => clip.id));
  const requestsByAsset = new Map<
    string,
    Array<{
      clip: RenderClip;
      runtime: MediaRuntime;
      surface: VideoSurface;
      requestedTime: number;
      sequential: boolean;
    }>
  >();
  for (const clip of frame.residentClips) {
    if (!clip.assetId) continue;
    const runtime = mediaRuntimes.get(clip.assetId);
    if (!runtime?.videoSink || !runtime.width || !runtime.height) continue;
    const surface = ensureVideoSurface(clip, runtime.width / runtime.height);
    // Playback warmup is submitted after the visible frame, never in its decode barrier.
    if (mode === "playback" && !activeIds.has(clip.id)) continue;
    if (mode === "playback" && !clip.visible) continue;
    const requestedTime = activeIds.has(clip.id)
      ? clip.offset + (time - clip.start) * THREE.MathUtils.clamp(clip.speed / 100, 0.01, 10)
      : Math.max(0, clip.offset);
    if (surface.frame && Math.abs(surface.requestedTime - requestedTime) <= 0.000001) continue;
    const requests = requestsByAsset.get(clip.assetId) ?? [];
    requests.push({ clip, runtime, surface, requestedTime, sequential: mode !== "seek" && activeIds.has(clip.id) });
    requestsByAsset.set(clip.assetId, requests);
  }
  const decoded: Array<{
    clip: RenderClip;
    requestedTime: number;
    sample: Awaited<ReturnType<VideoSampleSink["getSample"]>>;
  }> = [];
  const results = await Promise.allSettled(
    [...requestsByAsset.values()].map(async (requests) => {
      requests.sort((left, right) => Number(activeIds.has(right.clip.id)) - Number(activeIds.has(left.clip.id)));
      for (const request of requests) {
        if (!isCurrent()) break;
        const sample = await decodeVideoSurfaceSample(
          request.surface,
          request.runtime,
          request.requestedTime,
          request.sequential,
        ).catch((error) => {
          if (mode === "export") throw error;
          return null;
        });
        decoded.push({ clip: request.clip, requestedTime: request.requestedTime, sample });
      }
    }),
  );
  const failure = results.find((result) => result.status === "rejected");
  if (!isCurrent()) {
    for (const { sample } of decoded) sample?.close();
    return { retiredFrames, readyClipIds, samplesToClose };
  }
  if (failure?.status === "rejected") {
    for (const { sample } of decoded) sample?.close();
    throw failure.reason;
  }
  for (const { clip, requestedTime, sample } of decoded) {
    if (!sample) continue;
    samplesToClose.push(sample);
    const surface = ensureVideoSurface(clip, sample.displayWidth / sample.displayHeight);
    surface.requestedTime = requestedTime;
    if (Math.abs(surface.timestamp - sample.timestamp) <= 0.000001) continue;
    const decodedFrame = sample.toVideoFrame();
    if (surface.frame) retiredFrames.push(surface.frame);
    surface.frame = decodedFrame;
    surface.timestamp = sample.timestamp;
    surface.texture.setFrame(decodedFrame);
    if (!reportedVideoClips.has(clip.id)) readyClipIds.push({ clipId: clip.id, timestamp: sample.timestamp });
  }
  for (const surface of videoSurfaces.values()) parkTimelineRoot(surface.mesh);

  for (const clip of frame.activeClips) {
    const surface = videoSurfaces.get(clip.id);
    if (!surface) continue;
    const requestedTime = clip.offset + (time - clip.start) * THREE.MathUtils.clamp(clip.speed / 100, 0.01, 10);
    if (!surface.frame || Math.abs(surface.requestedTime - requestedTime) > 0.000001) continue;
    surface.mesh.visible = clip.visible;
    applyVisualTransform(surface.mesh, surface.mesh.material, clip);
    const frameWidth = Math.max(1, surface.frame?.displayWidth ?? 1);
    const frameHeight = Math.max(1, surface.frame?.displayHeight ?? 1);
    applyTextureCrop(surface, clip, frameWidth, frameHeight);
  }
  return { retiredFrames, readyClipIds, samplesToClose };
}

function removeImageSurface(id: string) {
  const surface = imageSurfaces.get(id);
  if (!surface) return;
  if (mediaBuffer.releaseInstance(surface.assetId, `three-image-surface:${id}`)) return;
  disposeImageSurface(id, surface);
}

function disposeImageSurface(id: string, surface: ImageSurface) {
  surface.texture.dispose();
  surface.mesh.geometry.dispose();
  surface.mesh.material.dispose();
  surface.mesh.removeFromParent();
  imageSurfaces.delete(id);
  if (timelineRoots.get(id) === surface.mesh) timelineRoots.delete(id);
}

function ensureImageSurface(clip: RenderClip, runtime: ImageRuntime) {
  let surface = imageSurfaces.get(clip.id);
  const aspect = runtime.width / runtime.height;
  if (surface && surface.assetId !== clip.assetId) {
    removeImageSurface(clip.id);
    surface = undefined;
  }
  if (!surface) {
    const assetId = clip.assetId!;
    surface = mediaBuffer.instantiateSync<ImageSurface>(
      assetId,
      `three-image-surface:${clip.id}`,
      () => {
        const texture = new THREE.Texture(runtime.bitmap);
        // Raster images may contain per-pixel alpha even at full clip opacity.
        // Keep this on the texture so material rebuilds preserve source blending.
        texture.userData.gfxSourceAlpha = true;
        texture.flipY = runtime.bitmapFlipY;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.generateMipmaps = false;
        texture.needsUpdate = true;
        const material = createVisualMaterial(texture, clip);
        const fitted = fittedPlaneSize(aspect);
        const mesh = new THREE.Mesh(createVisualPlaneGeometry(fitted.width, fitted.height, clip), material);
        mesh.name = `media:${clip.id}`;
        graphics?.scene.add(mesh);
        timelineRoots.set(clip.id, mesh);
        return { assetId, mesh, texture, aspect, effectSignature: visualEffectSignature(clip), cropSignature: "" };
      },
      (value) => disposeImageSurface(clip.id, value),
    );
    imageSurfaces.set(clip.id, surface);
  }
  refreshVisualMaterial(surface, clip);
  return surface;
}

function updateImageSurfaces(frame: RenderFrameIndex) {
  let changed = false;
  for (const id of imageSurfaces.keys())
    if (!frame.imageIds.has(id)) {
      removeImageSurface(id);
      changed = true;
    }
  for (const clip of frame.residentClips) {
    if (!clip.assetId) continue;
    const runtime = imageRuntimes.get(clip.assetId);
    if (!runtime) continue;
    const existed = imageSurfaces.has(clip.id);
    ensureImageSurface(clip, runtime);
    changed ||= !existed;
  }
  for (const surface of imageSurfaces.values()) parkTimelineRoot(surface.mesh);
  let activeCount = 0;
  for (const clip of frame.activeClips) {
    if (!clip.assetId) continue;
    const runtime = imageRuntimes.get(clip.assetId);
    if (!runtime) continue;
    const surface = ensureImageSurface(clip, runtime);
    surface.mesh.visible = clip.visible;
    applyVisualTransform(surface.mesh, surface.mesh.material, clip);
    applyTextureCrop(surface, clip, runtime.width, runtime.height);
    activeCount++;
  }
  if (reportedImageObjectCount !== activeCount) {
    reportedImageObjectCount = activeCount;
    send({ type: "image-object-count", count: activeCount });
  }
  return changed;
}

function removeModelSurface(id: string) {
  const surface = modelSurfaces.get(id);
  if (!surface) return;
  if (mediaBuffer.releaseInstance(surface.assetId, `three-model-surface:${id}`)) return;
  disposeModelSurface(id, surface);
}

function disposeModelSurface(id: string, surface: ModelSurface) {
  surface.mixer?.stopAllAction();
  surface.mixer?.uncacheRoot(surface.model);
  surface.materials.forEach((material) => material.dispose());
  surface.deformGeometries.forEach(({ geometry }) => geometry.dispose());
  const skeletons = new Set<THREE.Skeleton>();
  surface.model.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) skeletons.add((object as THREE.SkinnedMesh).skeleton);
  });
  for (const skeleton of skeletons) skeleton.dispose();
  surface.root.removeFromParent();
  modelSurfaces.delete(id);
  if (timelineRoots.get(id) === surface.root) timelineRoots.delete(id);
}

function ensureModelSurface(clip: RenderClip, runtime: ModelRuntime) {
  let surface = modelSurfaces.get(clip.id);
  if (surface && surface.assetId !== clip.assetId) {
    removeModelSurface(clip.id);
    surface = undefined;
  }
  if (surface) return surface;
  const assetId = clip.assetId!;
  surface = mediaBuffer.instantiateSync<ModelSurface>(
    assetId,
    `three-model-surface:${clip.id}`,
    () => {
      const model = cloneSkinned(runtime.scene) as THREE.Group;
      const objects: THREE.Object3D[] = [];
      const materials: Array<THREE.Material & { color?: THREE.Color }> = [];
      const deformGeometries: ModelDeformGeometry[] = [];
      const bones = new Map<string, ModelBoneRuntime>();
      // THREE-OPT: flatten the cloned model once; frame updates no longer traverse its scene graph.
      model.traverse((object) => {
        objects.push(object);
        if ((object as THREE.Bone).isBone) {
          const bone = object as THREE.Bone;
          const path = modelBonePath(bone, model);
          bones.set(path, {
            bone,
            position: bone.position.clone(),
            quaternion: bone.quaternion.clone(),
            scale: bone.scale.clone(),
          });
        }
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.geometry = mesh.geometry.clone();
        const position = mesh.geometry.getAttribute("position");
        if (position) {
          const basePositions = new Float32Array(position.count * 3);
          for (let index = 0; index < position.count; index++) {
            const offset = index * 3;
            basePositions[offset] = position.getX(index);
            basePositions[offset + 1] = position.getY(index);
            basePositions[offset + 2] = position.getZ(index);
          }
          deformGeometries.push({ geometry: mesh.geometry, position, basePositions });
        }
        if (Array.isArray(mesh.material)) mesh.material = mesh.material.map((material) => material.clone());
        else mesh.material = mesh.material.clone();
        const meshMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        meshMaterials.forEach((material) => {
          material.userData.gfxBaseOpacity = material.opacity;
          const color = (material as THREE.Material & { color?: THREE.Color }).color;
          if (color) material.userData.gfxBaseColor = color.getHex();
          materials.push(material as THREE.Material & { color?: THREE.Color });
        });
      });
      const root = new THREE.Group();
      root.name = `timeline:${clip.id}`;
      root.add(model);
      graphics?.scene.add(root);
      timelineRoots.set(clip.id, root);
      const mixer = runtime.animations.length ? new THREE.AnimationMixer(model) : undefined;
      return {
        assetId,
        root,
        model,
        mixer,
        actions: new Map(),
        animationSignature: "",
        duration: runtime.duration,
        bones,
        objects,
        materials,
        deformGeometries,
        deformSignature: "",
      };
    },
    (value) => disposeModelSurface(clip.id, value),
  );
  modelSurfaces.set(clip.id, surface);
  void graphics?.precompile();
  return surface;
}

function applyModelTransform(surface: ModelSurface, clip: RenderClip) {
  let positionX = clip.positionX / 100;
  let positionY = -clip.positionY / 100;
  let scaleX = ((clip.scale / 100) * clip.scaleX) / 100;
  let scaleY = ((clip.scale / 100) * clip.scaleY) / 100;
  let rotationZ = -THREE.MathUtils.degToRad(clip.rotation);
  let opacity = clip.opacity / 100;
  for (const effect of clip.effects) {
    // Imported glTF materials are not node materials. Never leak a regional
    // filter across the whole model when it cannot be composited per fragment.
    if (!effect.enabled || effect.filterRegion || isNeutralClipEffect(effect)) continue;
    if (effect.kind === "transform") {
      positionX += (effect.params.x ?? 0) / 100;
      positionY -= (effect.params.y ?? 0) / 100;
      const effectScale = (effect.params.scale ?? 100) / 100;
      scaleX *= effectScale;
      scaleY *= effectScale;
      rotationZ -= THREE.MathUtils.degToRad(effect.params.rotation ?? 0);
    }
  }
  surface.root.position.set(positionX, positionY, clip.positionZ / 100);
  surface.root.rotation.set(
    THREE.MathUtils.degToRad(clip.rotationX),
    THREE.MathUtils.degToRad(clip.rotationY),
    rotationZ,
  );
  surface.root.scale.set(Math.max(0.001, scaleX), Math.max(0.001, scaleY), Math.max(0.001, clip.scale / 100));
  surface.root.renderOrder = 0;
  surface.root.layers.set(THREE.MathUtils.clamp(clip.layer, 0, 31));
  if (surface.appearanceClip === clip) return;
  surface.appearanceClip = clip;
  // THREE-OPT: operate on the flat Object3D/material arrays captured at instantiation.
  for (const object of surface.objects) object.renderOrder = 0;
  for (const material of surface.materials) {
    const color =
      material.color && material.userData.gfxBaseColor !== undefined
        ? modelTintScratch.setHex(material.userData.gfxBaseColor)
        : undefined;
    let materialOpacity = opacity;
    const actionOrder = clip.propertyActionOrder ?? ["colorGrading", "effects"];
    for (const action of actionOrder) {
      if (action === "colorGrading" && color) applyModelColorGrading(color, clip.colorGrading);
      if (action !== "effects") continue;
      for (const effect of clip.effects) {
        if (!effect.enabled || effect.filterRegion || isNeutralClipEffect(effect)) continue;
        if (effect.kind === "opacity") materialOpacity *= (effect.params.amount ?? 100) / 100;
        else if (effect.kind === "brightness" && color)
          color.multiplyScalar(Math.max(0, 1 + (effect.params.amount ?? 0) / 100));
        else if (effect.kind === "tint" && color)
          color.multiply(
            modelEffectColorScratch.setRGB(
              (effect.params.red ?? 100) / 100,
              (effect.params.green ?? 100) / 100,
              (effect.params.blue ?? 100) / 100,
            ),
          );
        else if (effect.kind === "contrast" && color)
          applyColorContrast(color, Math.max(0, 1 + (effect.params.amount ?? 0) / 100));
        else if (effect.kind === "saturation" && color)
          applyColorSaturation(color, Math.max(0, (effect.params.amount ?? 100) / 100));
        else if (effect.kind === "gamma" && color)
          applyColorGamma(color, Math.max(0.01, (effect.params.amount ?? 100) / 100));
        else if (effect.kind === "hue" && color) color.offsetHSL((effect.params.angle ?? 0) / 360, 0, 0);
        else if (effect.kind === "chromaKey" && color) {
          const key = modelEffectColorScratch.setRGB(
            (effect.params.red ?? 0) / 100,
            (effect.params.green ?? 100) / 100,
            (effect.params.blue ?? 0) / 100,
          );
          const distanceToKey = Math.hypot(color.r - key.r, color.g - key.g, color.b - key.b);
          const threshold = Math.max(0, (effect.params.threshold ?? 20) / 100);
          const softness = Math.max(0.001, (effect.params.softness ?? 10) / 100);
          materialOpacity *= THREE.MathUtils.smoothstep(distanceToKey, threshold, threshold + softness);
        }
      }
    }
    material.opacity = THREE.MathUtils.clamp((material.userData.gfxBaseOpacity ?? 1) * materialOpacity, 0, 1);
    material.transparent = material.userData.gfxSvgMaterial === true || material.opacity < 1;
    if (material.color && color) material.color.copy(color);
  }
  applyModelMeshDeformation(surface, clip.effects);
}

function applyModelColorGrading(color: THREE.Color, grading: RenderClip["colorGrading"]) {
  if (isNeutralColorGrading(grading)) return;
  const temperature = THREE.MathUtils.clamp(grading.temperature / 100, -1, 1);
  const tint = THREE.MathUtils.clamp(grading.tint / 100, -1, 1);
  color.multiplyScalar(2 ** THREE.MathUtils.clamp(grading.exposure, -10, 10));
  color.multiply(
    modelEffectColorScratch.setRGB(
      1 + temperature * 0.18 + tint * 0.04,
      1 - tint * 0.1,
      1 - temperature * 0.18 + tint * 0.04,
    ),
  );
  color.r = Math.max(
    0,
    (color.r + grading.liftRed / 500) ** (1 / Math.max(0.1, 1 + grading.gammaRed / 100)) *
      Math.max(0, 1 + grading.gainRed / 100),
  );
  color.g = Math.max(
    0,
    (color.g + grading.liftGreen / 500) ** (1 / Math.max(0.1, 1 + grading.gammaGreen / 100)) *
      Math.max(0, 1 + grading.gainGreen / 100),
  );
  color.b = Math.max(
    0,
    (color.b + grading.liftBlue / 500) ** (1 / Math.max(0.1, 1 + grading.gammaBlue / 100)) *
      Math.max(0, 1 + grading.gainBlue / 100),
  );
  applyColorContrast(color, Math.max(0, 1 + grading.contrast / 100));
  applyColorSaturation(color, Math.max(0, 1 + grading.saturation / 100));
  color.offsetHSL(grading.hue / 360, 0, 0);
  const fade = THREE.MathUtils.clamp(grading.fade / 100, 0, 1);
  color.multiplyScalar(1 - fade * 0.16).addScalar(fade * 0.12);
}

function applyColorContrast(color: THREE.Color, amount: number) {
  color.setRGB((color.r - 0.5) * amount + 0.5, (color.g - 0.5) * amount + 0.5, (color.b - 0.5) * amount + 0.5);
}

function applyColorSaturation(color: THREE.Color, amount: number) {
  const gray = color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
  color.setRGB(gray + (color.r - gray) * amount, gray + (color.g - gray) * amount, gray + (color.b - gray) * amount);
}

function applyColorGamma(color: THREE.Color, gamma: number) {
  const exponent = 1 / gamma;
  color.setRGB(Math.max(0, color.r) ** exponent, Math.max(0, color.g) ** exponent, Math.max(0, color.b) ** exponent);
}

function applyModelMeshDeformation(surface: ModelSurface, effects: readonly ClipEffect[]) {
  const deformations = effects.filter(
    (effect) => effect.enabled && !isNeutralClipEffect(effect) && effect.kind === "meshDeform" && !effect.filterRegion,
  );
  const signature = JSON.stringify(deformations);
  if (signature === surface.deformSignature) return;
  surface.deformSignature = signature;
  for (const target of surface.deformGeometries) {
    const { position, basePositions } = target;
    for (let index = 0; index < position.count; index++) {
      const offset = index * 3;
      let x = basePositions[offset];
      let y = basePositions[offset + 1];
      const z = basePositions[offset + 2];
      for (const effect of deformations) {
        const angle = THREE.MathUtils.degToRad(effect.params.angle ?? 0);
        const coordinate = x * Math.cos(angle) + y * Math.sin(angle);
        const displacement =
          (Math.sin(
            coordinate * Math.max(0, effect.params.frequency ?? 2) + THREE.MathUtils.degToRad(effect.params.phase ?? 0),
          ) *
            (effect.params.amount ?? 25)) /
          100;
        x -= Math.sin(angle) * displacement;
        y += Math.cos(angle) * displacement;
      }
      position.setXYZ(index, x, y, z);
    }
    position.needsUpdate = true;
    if (target.geometry.getAttribute("normal")) target.geometry.computeVertexNormals();
    target.geometry.computeBoundingBox();
    target.geometry.computeBoundingSphere();
  }
}

function updateModelSurfaces(time: number, frame: RenderFrameIndex) {
  for (const id of modelSurfaces.keys()) if (!frame.modelIds.has(id)) removeModelSurface(id);
  for (const clip of frame.residentClips) {
    if (!clip.assetId) continue;
    const runtime = modelRuntimes.get(clip.assetId);
    if (runtime) ensureModelSurface(clip, runtime);
  }
  for (const surface of modelSurfaces.values()) parkTimelineRoot(surface.root);
  let active = 0;
  for (const clip of frame.activeClips) {
    if (!clip.assetId) continue;
    const runtime = modelRuntimes.get(clip.assetId);
    if (!runtime) continue;
    const surface = ensureModelSurface(clip, runtime);
    surface.root.visible = clip.visible;
    applyModelTransform(surface, clip);
    const animationTime = clip.offset + (time - clip.start) * THREE.MathUtils.clamp(clip.speed / 100, 0.01, 10);
    evaluateModelAnimation(surface, clip, runtime, animationTime);
    applyModelBonePoses(surface, clip);
    active++;
  }
  activeModelObjectCount = active;
}

function modelAnimationLayers(clip: RenderClip, runtime: ModelRuntime) {
  if (clip.modelAnimationLayers) return clip.modelAnimationLayers;
  const animation = runtime.animations.find((item) => item.name === clip.modelAnimation) ?? runtime.animations[0];
  return animation
    ? [
        {
          id: "legacy",
          animation: animation.name,
          enabled: true,
          weight: 1,
          timeScale: 1,
          offset: 0,
          loop: "repeat" as const,
          additive: false,
        },
      ]
    : [];
}

function evaluateModelAnimation(surface: ModelSurface, clip: RenderClip, runtime: ModelRuntime, time: number) {
  for (const rest of surface.bones.values()) {
    rest.bone.position.copy(rest.position);
    rest.bone.quaternion.copy(rest.quaternion);
    rest.bone.scale.copy(rest.scale);
  }
  if (!surface.mixer) return;
  const layers = modelAnimationLayers(clip, runtime);
  const signature = JSON.stringify(
    layers.map(({ id, animation, enabled, loop, additive }) => [id, animation, enabled, loop, additive]),
  );
  if (signature !== surface.animationSignature) {
    for (const action of surface.actions.values()) {
      action.stop();
      surface.mixer.uncacheAction(action.getClip(), surface.model);
    }
    surface.actions.clear();
    for (const layer of layers) {
      if (!layer.enabled) continue;
      const source = runtime.animations.find((animation) => animation.name === layer.animation);
      if (!source) continue;
      const animation = layer.additive ? THREE.AnimationUtils.makeClipAdditive(source.clone()) : source;
      const action = surface.mixer.clipAction(animation).reset().play();
      action.clampWhenFinished = layer.loop === "once";
      action.setLoop(
        layer.loop === "once" ? THREE.LoopOnce : layer.loop === "pingpong" ? THREE.LoopPingPong : THREE.LoopRepeat,
        Infinity,
      );
      surface.actions.set(layer.id, action);
    }
    surface.animationSignature = signature;
  }
  for (const layer of layers) {
    const action = surface.actions.get(layer.id);
    if (!action) continue;
    const duration = Math.max(0, action.getClip().duration);
    action.enabled = layer.enabled && layer.weight > 0;
    action.setEffectiveWeight(THREE.MathUtils.clamp(layer.weight, 0, 1));
    action.time = modelAnimationLayerTime((time + layer.offset) * layer.timeScale, duration, layer.loop);
  }
  surface.mixer.update(0);
}

function modelAnimationLayerTime(time: number, duration: number, loop: "once" | "repeat" | "pingpong") {
  if (duration <= 0) return Math.max(0, time);
  if (loop === "once") return THREE.MathUtils.clamp(time, 0, duration);
  const cycle = Math.floor(time / duration);
  const wrapped = ((time % duration) + duration) % duration;
  return loop === "pingpong" && Math.abs(cycle) % 2 === 1 ? duration - wrapped : wrapped;
}

const bonePoseEuler = new THREE.Euler();
const bonePoseQuaternion = new THREE.Quaternion();
const bonePoseVector = new THREE.Vector3();

function applyModelBonePoses(surface: ModelSurface, clip: RenderClip) {
  for (const [path, pose] of Object.entries(clip.modelBonePoses ?? {})) {
    const target = surface.bones.get(path);
    if (!target) continue;
    target.bone.position.add(bonePoseVector.set(...pose.position));
    bonePoseEuler.set(
      THREE.MathUtils.degToRad(pose.rotation[0]),
      THREE.MathUtils.degToRad(pose.rotation[1]),
      THREE.MathUtils.degToRad(pose.rotation[2]),
    );
    target.bone.quaternion.multiply(bonePoseQuaternion.setFromEuler(bonePoseEuler));
    target.bone.scale.multiply(bonePoseVector.set(...pose.scale));
  }
}

function modelBonePath(bone: THREE.Bone, root: THREE.Object3D) {
  const parts: string[] = [];
  for (let current: THREE.Object3D | null = bone; current && current !== root; current = current.parent) {
    const label = current.name || current.type;
    const siblings = current.parent?.children.filter((item) => (item.name || item.type) === label) ?? [current];
    const suffix = siblings.length > 1 ? ` [${siblings.indexOf(current) + 1}]` : "";
    parts.unshift(`${label}${suffix}`);
  }
  return parts.join("/") || bone.name || bone.type;
}

function collectModelBoneNames(root: THREE.Object3D) {
  const names: string[] = [];
  root.traverse((object) => {
    if ((object as THREE.Bone).isBone) names.push(modelBonePath(object as THREE.Bone, root));
  });
  return names;
}

function parkTimelineRoot(root: THREE.Object3D) {
  root.visible = false;
}

function canParentObject(object: THREE.Object3D, parent: THREE.Object3D) {
  for (let current: THREE.Object3D | null = parent; current; current = current.parent)
    if (current === object) return false;
  return object !== parent;
}

function removeParticleSurface(id: string) {
  const surface = particleSurfaces.get(id);
  if (!surface) return;
  surface.root.removeFromParent();
  surface.root.geometry.dispose();
  surface.material.dispose();
  particleSurfaces.delete(id);
  if (timelineRoots.get(id) === surface.root) timelineRoots.delete(id);
}

function ensureParticleSurface(clip: RenderClip, renderer: THREE.WebGPURenderer) {
  const spec = clip.particleSystem!;
  const count = Math.max(1, Math.min(100_000, Math.floor(spec.count)));
  const gpu =
    (renderer.backend as THREE.WebGPURenderer["backend"] & { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  const signature = JSON.stringify([count, spec.size, spec.spread, spec.speed, gpu]);
  let surface = particleSurfaces.get(clip.id);
  if (surface?.signature === signature) {
    surface.material.color.setHex(spec.color);
    return surface;
  }
  if (surface) removeParticleSurface(clip.id);
  const geometry = new THREE.BufferGeometry();
  const material = new THREE.PointsNodeMaterial({
    color: spec.color,
    size: Math.max(0.001, spec.size),
    sizeAttenuation: true,
    transparent: clip.opacity < 100,
    depthTest: true,
    depthWrite: clip.opacity >= 100,
  });
  let positions: THREE.BufferAttribute | THREE.StorageBufferAttribute;
  let timeNode: any;
  let computeNode: any;
  if (gpu) {
    positions = new THREE.StorageBufferAttribute(new Float32Array(count * 4), 4);
    const positionStorage = storage(positions, "vec4", count);
    timeNode = uniform(0);
    computeNode = Fn(() => {
      const index = float(instanceIndex);
      const phase = index.mul(12.9898);
      const motion = timeNode.mul(spec.speed);
      const radius = sin(index.mul(0.73).add(motion)).mul(0.5).add(0.5).mul(spec.spread);
      positionStorage
        .element(instanceIndex)
        .assign(
          vec4(
            cos(phase.add(motion)).mul(radius),
            sin(index.mul(0.37).add(motion.mul(1.7))).mul(spec.spread),
            sin(phase.add(motion)).mul(radius),
            1,
          ),
        );
    })().compute(count);
    material.positionNode = positionStorage.element(vertexIndex).xyz;
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  } else {
    positions = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    geometry.setAttribute("position", positions);
  }
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.max(0.001, spec.spread) * Math.sqrt(3));
  const root = new THREE.Points(geometry, material);
  root.name = `timeline:${clip.id}`;
  graphics?.scene.add(root);
  timelineRoots.set(clip.id, root);
  surface = { root, material, signature, gpu, positions, timeNode, computeNode };
  particleSurfaces.set(clip.id, surface);
  return surface;
}

function updateParticleSurfaces(time: number, frame: RenderFrameIndex, renderer = graphics?.renderer) {
  if (!renderer) return;
  for (const id of particleSurfaces.keys()) if (!frame.particleIds.has(id)) removeParticleSurface(id);
  for (const clip of frame.residentClips) if (clip.particleSystem) ensureParticleSurface(clip, renderer);
  for (const surface of particleSurfaces.values()) parkTimelineRoot(surface.root);
  let active = 0;
  for (const clip of frame.activeClips) {
    const spec = clip.particleSystem;
    if (!spec) continue;
    const surface = ensureParticleSurface(clip, renderer);
    const localTime = clip.offset + (time - clip.start) * THREE.MathUtils.clamp(clip.speed / 100, 0.01, 10);
    if (surface.gpu) {
      surface.timeNode.value = localTime;
      renderer.compute(surface.computeNode);
    } else {
      const positions = surface.positions as THREE.BufferAttribute;
      for (let index = 0; index < positions.count; index++) {
        const phase = index * 12.9898;
        const motion = localTime * spec.speed;
        const radius = (Math.sin(index * 0.73 + motion) * 0.5 + 0.5) * spec.spread;
        positions.setXYZ(
          index,
          Math.cos(phase + motion) * radius,
          Math.sin(index * 0.37 + motion * 1.7) * spec.spread,
          Math.sin(phase + motion) * radius,
        );
      }
      positions.needsUpdate = true;
    }
    surface.root.visible = clip.visible;
    surface.root.layers.set(THREE.MathUtils.clamp(clip.layer, 0, 31));
    applyVisualTransform(surface.root, surface.material, clip);
    active++;
  }
  activeParticleObjectCount = active;
}

async function updateTimelineSceneObjects(frame: RenderFrameIndex) {
  if (!sceneCore) return false;
  // The caret owns its material; detach before replaced text roots are disposed.
  textCaret.line.removeFromParent();
  let changed = false;
  for (const id of sceneClipSignatures.keys()) {
    if (!frame.sceneObjectIds.has(id)) {
      const root = sceneCore.getObject(id);
      sceneCore.remove(id);
      if (root) unregisterTimelineRoot(root);
      sceneClipSignatures.delete(id);
      sceneClipStructuralSignatures.delete(id);
      changed = true;
    }
  }
  for (const clip of frame.residentClips) {
    const object = clip.sceneObject;
    if (!object) continue;
    const signature = sceneObjectStructuralSignature(object);
    if (sceneClipStructuralSignatures.get(object.id) !== signature) {
      const root = await sceneCore.upsert(object);
      timelineRoots.set(clip.id, root);
      sceneClipSignatures.set(object.id, object);
      sceneClipStructuralSignatures.set(object.id, signature);
      send({ type: "geometry-ready", id: object.id });
      changed = true;
    }
  }
  for (const objectId of sceneClipSignatures.keys()) {
    const root = sceneCore.getObject(objectId);
    if (root) parkTimelineRoot(root);
  }
  activeSceneObjectCount = 0;
  for (const clip of frame.activeClips) {
    if (!clip.sceneObject) continue;
    const root = sceneCore.getObject(clip.sceneObject.id);
    if (!root) continue;
    root.visible = clip.sceneObject.visible ?? true;
    activeSceneObjectCount++;
  }
  return changed;
}

/**
 * Evaluated clips are fresh objects on every frame. A reference comparison
 * therefore rebuilt geometry and materials even when the evaluated values had
 * not changed. The structural signature lets ThreeSceneCore run only for a
 * genuinely observable object change.
 */
function sceneObjectStructuralSignature(object: SceneObjectSpec) {
  const cached = sceneObjectSignatureCache.get(object);
  if (cached) return cached;
  const signature = JSON.stringify(object);
  sceneObjectSignatureCache.set(object, signature);
  return signature;
}

function reportActiveSceneObjectCount() {
  const total = activeSceneObjectCount + activeModelObjectCount + activeParticleObjectCount;
  if (reportedSceneObjectCount !== total) {
    reportedSceneObjectCount = total;
    send({ type: "scene-object-count", count: total });
  }
}

function clipPickResult(clipId: string): PreviewPickResult {
  if (sceneClipSignatures.get(`timeline:${clipId}`)?.geometry.kind !== "text2d") return { clipId };
  const root = timelineRoots.get(clipId);
  const textBounds = root && graphics ? previewTextBounds(root, graphics.previewCamera) : undefined;
  return { clipId, textBounds, textCaretOffset: root ? previewTextCaretOffset(root, previewRaycaster.ray) : undefined };
}

function pickSceneObject(ndcX: number, ndcY: number) {
  if (!graphics) return {};
  // Camera-view picking must not see the inspector-only camera helper: its
  // near-plane geometry covers the viewport and would swallow every object
  // hover before a timeline root can be reached.
  matchPreviewLayerMask(previewRaycaster, graphics.previewCamera);
  previewPointer.set(THREE.MathUtils.clamp(ndcX, -1, 1), THREE.MathUtils.clamp(ndcY, -1, 1));
  previewRaycaster.setFromCamera(previewPointer, graphics.previewCamera);
  previewPickRoots.length = 0;
  if (transformHandles?.pickRoot.visible) previewPickRoots.push(transformHandles.pickRoot);
  if (previewView === "inspector") {
    for (const root of cameraHandles?.pickRoots ?? []) if (root.visible) previewPickRoots.push(root);
  }
  previewPickRoots.push(...activePickRoots);
  const intersections = previewRaycaster
    .intersectObjects(previewPickRoots, true)
    .filter((hit) => hit.object.visible && worldVisible(hit.object) && hit.object !== cachedPreviewSurface?.mesh)
    .sort(comparePickIntersections);
  const handleHit = intersections.find((hit) => typeof hit.object.userData.gfxTransformHandleKind === "string");
  if (handleHit && transformHandleClipId) {
    return {
      ...clipPickResult(transformHandleClipId),
      handle: handleHit.object.userData.gfxTransformHandleKind as TransformHandleKind,
    } satisfies PreviewPickResult;
  }
  const boundsHit = intersections.some((hit) => hit.object.userData.gfxTransformBounds === true);
  if (boundsHit && transformHandleClipId) {
    return clipPickResult(transformHandleClipId);
  }
  const cameraHandle =
    previewView === "inspector"
      ? intersections
          .map((hit) => cameraHandleKind(hit.object))
          .find((handle): handle is CameraHandleKind => Boolean(handle))
      : undefined;
  if (cameraHandle) return { camera: true, cameraHandle } satisfies PreviewPickResult;
  const cameraHit =
    previewView === "inspector" &&
    intersections.some((hit) => {
      for (let object: THREE.Object3D | null = hit.object; object; object = object.parent) {
        if (object.userData.gfxCameraHandle || object.name === `editor:${sceneSettings.camera.id}`) return true;
      }
      return false;
    });
  if (cameraHit) return { camera: true } satisfies PreviewPickResult;
  for (const hit of intersections) {
    let object: THREE.Object3D | null = hit.object;
    while (object) {
      if (object.name.startsWith("media:"))
        return { clipId: object.name.slice("media:".length) } satisfies PreviewPickResult;
      if (object.name.startsWith("timeline:")) return clipPickResult(object.name.slice("timeline:".length));
      object = object.parent;
    }
  }
  return {};
}

function cameraHandleKind(hitObject: THREE.Object3D) {
  for (let object: THREE.Object3D | null = hitObject; object; object = object.parent) {
    if (typeof object.userData.gfxCameraHandleKind === "string")
      return object.userData.gfxCameraHandleKind as CameraHandleKind;
  }
  return undefined;
}

function comparePickIntersections(a: THREE.Intersection, b: THREE.Intersection) {
  return a.distance - b.distance;
}

function unregisterTimelineRoot(root: THREE.Object3D) {
  for (const [id, candidate] of timelineRoots) if (candidate === root) timelineRoots.delete(id);
}

/** THREE-OPT: parent through indexed Object3D roots; never recursively scan the scene per frame. */
function applyTimelineHierarchy(clips: RenderClip[]) {
  if (!graphics) return;
  activePickRoots.length = 0;
  activeHierarchyIds.clear();
  for (const clip of clips) activeHierarchyIds.add(clip.id);
  for (const clip of clips) {
    const root = timelineRoots.get(clip.id);
    if (!root) continue;
    const parent = clip.parentId ? timelineRoots.get(clip.parentId) : graphics.scene;
    if (parent && root.parent !== parent && canParentObject(root, parent)) parent.add(root);
    if (root.visible && (!clip.parentId || !activeHierarchyIds.has(clip.parentId))) activePickRoots.push(root);
  }
}

function worldVisible(object: THREE.Object3D) {
  for (let current: THREE.Object3D | null = object; current; current = current.parent)
    if (!current.visible) return false;
  return true;
}

function evaluateClipsAtTime(clips: RenderClip[], time: number) {
  let evaluated: RenderClip[] | undefined;
  for (let index = 0; index < clips.length; index++) {
    const clip = clips[index];
    const active = time >= clip.start && time < clip.start + clip.duration;
    const hasActiveFilter =
      active &&
      clip.filterStack.some(
        (filter) => filter.enabled && time >= filter.start && time < filter.start + filter.duration,
      );
    if ((!clip.keyframes.length || !active) && !hasActiveFilter) {
      evaluated?.push(clip);
      continue;
    }
    // THREE-OPT: preserve the original array until the first animated clip; avoid a scan + map.
    evaluated ??= clips.slice(0, index);
    const animated = clip.keyframes.length && active ? evaluateClipAtTime(clip, time) : clip;
    evaluated.push(hasActiveFilter ? applyRenderFilters(animated, time) : animated);
  }
  return evaluated ?? clips;
}

function keyframeTracksFor(source: object, keyframes: readonly ClipKeyframe[]) {
  let tracks = clipKeyframeTrackCache.get(source);
  if (tracks) return tracks;
  tracks = new Map<string, ClipKeyframe[]>();
  for (const keyframe of keyframes) {
    if (!keyframe.property) continue;
    const track = tracks.get(keyframe.property);
    if (track) track.push(keyframe);
    else tracks.set(keyframe.property, [keyframe]);
  }
  for (const track of tracks.values()) track.sort((a, b) => a.time - b.time);
  clipKeyframeTrackCache.set(source, tracks);
  return tracks;
}

function keyframeRightIndex(keys: readonly { time: number }[], time: number) {
  let low = 0;
  let high = keys.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (keys[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return Math.min(low, keys.length - 1);
}

function evaluateClipAtTime(clip: RenderClip, timelineTime: number) {
  const evaluated = {
    ...clip,
    colorGrading: { ...clip.colorGrading },
    effects: structuredClone(clip.effects),
    masks: structuredClone(clip.masks),
    particleSystem: clip.particleSystem ? { ...clip.particleSystem } : undefined,
    modelAnimationLayers: clip.modelAnimationLayers ? structuredClone(clip.modelAnimationLayers) : undefined,
    modelBonePoses: clip.modelBonePoses ? structuredClone(clip.modelBonePoses) : undefined,
    sceneObject: clip.sceneObject ? structuredClone(clip.sceneObject) : undefined,
  };
  const localTime = THREE.MathUtils.clamp(timelineTime - clip.start, 0, clip.duration);
  const remaining = Math.max(0, clip.duration - localTime);
  const transition = clipTransitionGain(clip, localTime);
  evaluated.opacity *= transition;
  const properties = keyframeTracksFor(clip, clip.keyframes);
  for (const [property, keys] of properties) {
    // THREE-OPT: tracks are sorted once and searched without reverse-array allocations.
    const rightIndex = keyframeRightIndex(keys, localTime);
    const right = keys[rightIndex];
    const left = keys[Math.max(0, right.time > localTime ? rightIndex - 1 : rightIndex)];
    let value = left.value;
    if (right !== left && left.interpolation !== "step") {
      let alpha = THREE.MathUtils.clamp((localTime - left.time) / Math.max(0.000001, right.time - left.time), 0, 1);
      if (left.interpolation === "smooth") alpha = alpha * alpha * (3 - 2 * alpha);
      else if (left.interpolation === "bezier") alpha = cubicBezierAt(left.easing, alpha);
      value = THREE.MathUtils.lerp(left.value, right.value, alpha);
    }
    setAnimatedClipProperty(evaluated, property, value);
  }
  if (evaluated.sceneObject?.transform) {
    const transform = evaluated.sceneObject.transform;
    const position = [...(transform.position ?? [0, 0, 0])] as [number, number, number];
    position[0] += (evaluated.positionX - clip.positionX) / 100;
    position[1] -= (evaluated.positionY - clip.positionY) / 100;
    position[2] += (evaluated.positionZ - clip.positionZ) / 100;
    transform.position = position;
    const rotation = [...(transform.rotation ?? [0, 0, 0])] as [number, number, number];
    rotation[0] += THREE.MathUtils.degToRad(evaluated.rotationX - clip.rotationX);
    rotation[1] += THREE.MathUtils.degToRad(evaluated.rotationY - clip.rotationY);
    rotation[2] -= THREE.MathUtils.degToRad(evaluated.rotation - clip.rotation);
    transform.rotation = rotation;
    const scale = [...(transform.scale ?? [1, 1, 1])] as [number, number, number];
    const globalRatio = evaluated.scale / Math.max(0.001, clip.scale);
    scale[0] *= (globalRatio * evaluated.scaleX) / Math.max(0.001, clip.scaleX);
    scale[1] *= (globalRatio * evaluated.scaleY) / Math.max(0.001, clip.scaleY);
    scale[2] *= globalRatio;
    transform.scale = scale;
    if (evaluated.sceneObject.material)
      evaluated.sceneObject.material.opacity =
        ((evaluated.sceneObject.material.opacity ?? 1) * evaluated.opacity) / Math.max(0.001, clip.opacity);
  }
  if (evaluated.sceneObject?.material) {
    for (const property of properties.keys()) {
      if (!property.startsWith("material.")) continue;
      const key = property.slice("material.".length);
      const value = (evaluated.sceneObject.material as unknown as Record<string, unknown>)[key];
      if (value === undefined) {
        const source = (clip.sceneObject?.material as unknown as Record<string, unknown> | undefined)?.[key];
        if (typeof source === "number")
          (evaluated.sceneObject.material as unknown as Record<string, number>)[key] = source;
      }
    }
    evaluated.sceneObject.material.effects = structuredClone(evaluated.effects);
  }
  if (evaluated.sceneObject?.geometry) {
    const geometry = evaluated.sceneObject.geometry;
    if (properties.has("fontSize")) geometry.size = animatedNumber(evaluated, "fontSize", geometry.size ?? 1.2);
    if (properties.has("letterSpacing"))
      geometry.letterSpacing = animatedNumber(evaluated, "letterSpacing", geometry.letterSpacing ?? 0);
    if (properties.has("textDepth")) geometry.depth = animatedNumber(evaluated, "textDepth", geometry.depth ?? 0.12);
    if (properties.has("textOutlineWidth")) {
      const width = animatedNumber(
        evaluated,
        "textOutlineWidth",
        geometry.outlineWidth ?? evaluated.sceneObject.material?.outlineWidth ?? 0.02,
      );
      if (geometry.kind === "text2d") geometry.outlineWidth = width;
      else if (evaluated.sceneObject.material) evaluated.sceneObject.material.outlineWidth = width;
    }
  }
  if (evaluated.sceneObject && (properties.has("instanceCount") || properties.has("instanceSpacing"))) {
    const count = Math.max(1, Math.min(1_000, Math.floor(evaluated.instanceCount)));
    evaluated.sceneObject.instances =
      count > 1
        ? Array.from({ length: count }, (_, index) => ({
            position: [(index - (count - 1) / 2) * evaluated.instanceSpacing, 0, 0] as [number, number, number],
          }))
        : undefined;
  }
  return evaluated;
}

function applyRenderFilters(source: RenderClip, timelineTime: number) {
  const evaluated: RenderClip = {
    ...source,
    effects: structuredClone(source.effects),
    sceneObject: source.sceneObject ? structuredClone(source.sceneObject) : undefined,
  };
  const activeFilters = source.filterStack
    .flatMap((filter) => {
      if (!filter.enabled || timelineTime < filter.start || timelineTime >= filter.start + filter.duration) return [];
      const result = evaluateFilter(filter, timelineTime);
      return result.visible && result.positionZ >= evaluated.positionZ ? [result] : [];
    })
    .sort((a, b) => a.positionZ - b.positionZ);
  for (const { effects } of activeFilters) {
    evaluated.effects.push(...effects);
    if (evaluated.sceneObject) applyEffectsToFilteredSceneObject(evaluated.sceneObject, effects);
  }
  if (evaluated.sceneObject?.material) evaluated.sceneObject.material.effects = structuredClone(evaluated.effects);
  return evaluated;
}

function evaluateFilter(filter: RenderFilter, timelineTime: number) {
  const transform = {
    positionX: filter.positionX,
    positionY: filter.positionY,
    positionZ: filter.positionZ,
    scale: filter.scale,
    scaleX: filter.scaleX,
    scaleY: filter.scaleY,
    rotation: filter.rotation,
    opacity: filter.opacity,
  };
  const localTime = THREE.MathUtils.clamp(timelineTime - filter.start, 0, filter.duration);
  const tracks = keyframeTracksFor(filter, filter.keyframes);
  for (const [property, keys] of tracks) {
    if (property in transform)
      transform[property as keyof typeof transform] = interpolateKeyframeTrack(keys, localTime);
  }
  const worldHeight = 9;
  const worldWidth = worldHeight * Math.max(0.000001, filter.compositionAspect);
  const region = {
    centerX: 0.5 + transform.positionX / 100 / worldWidth,
    centerY: 0.5 + transform.positionY / 100 / worldHeight,
    width: Math.max(0.000001, ((transform.scale / 100) * transform.scaleX) / 100),
    height: Math.max(0.000001, ((transform.scale / 100) * transform.scaleY) / 100),
    rotation: transform.rotation,
    opacity: THREE.MathUtils.clamp(transform.opacity / 100, 0, 1),
    aspect: filter.compositionAspect,
  };
  const classification = classifyFilterRegion(region);
  if (classification === "outside")
    return { effects: [] as ClipEffect[], region, visible: false, positionZ: transform.positionZ };
  const effects = structuredClone(filter.effects);
  for (const [property, keys] of tracks) {
    if (!property.startsWith("effect.")) continue;
    const [, effectId, key] = property.split(".");
    const effect = effects.find((item) => item.id === effectId);
    if (effect && key) effect.params[key] = interpolateKeyframeTrack(keys, localTime);
  }
  const activeRegion = classification === "full" && region.opacity >= 0.999 ? undefined : region;
  for (const effect of effects) effect.filterRegion = activeRegion;
  return { effects, region: activeRegion, visible: true, positionZ: transform.positionZ };
}

function interpolateKeyframeTrack(keys: ClipKeyframe[], localTime: number) {
  let rightIndex = keys.findIndex((keyframe) => keyframe.time >= localTime);
  if (rightIndex < 0) rightIndex = keys.length - 1;
  const right = keys[rightIndex];
  const left = keys[Math.max(0, right.time > localTime ? rightIndex - 1 : rightIndex)];
  if (right === left || left.interpolation === "step") return left.value;
  let alpha = THREE.MathUtils.clamp((localTime - left.time) / Math.max(0.000001, right.time - left.time), 0, 1);
  if (left.interpolation === "smooth") alpha = alpha * alpha * (3 - 2 * alpha);
  else if (left.interpolation === "bezier") alpha = cubicBezierAt(left.easing, alpha);
  return THREE.MathUtils.lerp(left.value, right.value, alpha);
}

function applyEffectsToFilteredSceneObject(object: SceneObjectSpec, effects: ClipEffect[]) {
  const transform = (object.transform ??= {});
  const position = [...(transform.position ?? [0, 0, 0])] as [number, number, number];
  const rotation = [...(transform.rotation ?? [0, 0, 0])] as [number, number, number];
  const scale = [...(transform.scale ?? [1, 1, 1])] as [number, number, number];
  for (const effect of effects) {
    if (!effect.enabled || isNeutralClipEffect(effect)) continue;
    if (effect.kind === "transform") {
      if (effect.filterRegion) continue;
      const x = (effect.params.x ?? 0) / 100;
      const y = -(effect.params.y ?? 0) / 100;
      position[0] += (Math.cos(rotation[2]) * x - Math.sin(rotation[2]) * y) * scale[0];
      position[1] += (Math.sin(rotation[2]) * x + Math.cos(rotation[2]) * y) * scale[1];
      const amount = (effect.params.scale ?? 100) / 100;
      scale[0] *= amount;
      scale[1] *= amount;
      rotation[2] -= THREE.MathUtils.degToRad(effect.params.rotation ?? 0);
    } else if (effect.kind === "opacity" && object.material) {
      if (effect.filterRegion) continue;
      object.material.opacity = ((object.material.opacity ?? 1) * (effect.params.amount ?? 100)) / 100;
    }
  }
  transform.position = position;
  transform.rotation = rotation;
  transform.scale = scale;
}

function setAnimatedClipProperty(clip: RenderClip & Record<string, unknown>, property: string, value: number) {
  if (property.startsWith("colorGrading.")) {
    const key = property.slice("colorGrading.".length);
    if (key && key !== "enabled") (clip.colorGrading as unknown as Record<string, number>)[key] = value;
    return;
  }
  if (property.startsWith("material.")) {
    const key = property.slice("material.".length);
    const material = clip.sceneObject?.material as unknown as Record<string, number> | undefined;
    if (material) material[key] = value;
    return;
  }
  if (property.startsWith("particleSystem.")) {
    const key = property.slice("particleSystem.".length);
    if (clip.particleSystem) (clip.particleSystem as unknown as Record<string, number>)[key] = value;
    return;
  }
  if (property.startsWith("animation.")) {
    const [, layerId, key] = property.split(".");
    const layer = clip.modelAnimationLayers?.find((item) => item.id === layerId);
    if (layer && (key === "weight" || key === "timeScale" || key === "offset")) layer[key] = value;
    return;
  }
  if (property.startsWith("bone.")) {
    const [, encodedPath, channel, axis] = property.split(".");
    const pose = encodedPath ? clip.modelBonePoses?.[decodeURIComponent(encodedPath)] : undefined;
    if (pose && (channel === "position" || channel === "rotation" || channel === "scale") && axis !== undefined)
      pose[channel][Number(axis) as 0 | 1 | 2] = value;
    return;
  }
  if (property.startsWith("effect.")) {
    const [, effectId, key] = property.split(".");
    const effect = clip.effects.find((item) => item.id === effectId);
    if (effect && key) effect.params[key] = value;
    return;
  }
  if (property.startsWith("mask.")) {
    const [, maskId, key] = property.split(".");
    const mask = clip.masks.find((item) => item.id === maskId);
    if (mask && key) (mask as unknown as Record<string, number>)[key] = value;
    return;
  }
  clip[property] = value;
}

function animatedNumber(value: object, property: string, fallback: number) {
  const result = (value as Record<string, unknown>)[property];
  return typeof result === "number" ? result : fallback;
}

function cubicBezierAt(easing: ClipKeyframe["easing"], x: number) {
  const { x1, y1, x2, y2 } = easing ?? { x1: 0.33, y1: 0, x2: 0.67, y2: 1 };
  let t = x;
  for (let index = 0; index < 6; index++) {
    const inverse = 1 - t;
    const estimate = 3 * inverse * inverse * t * x1 + 3 * inverse * t * t * x2 + t * t * t;
    const derivative = 3 * inverse * inverse * x1 + 6 * inverse * t * (x2 - x1) + 3 * t * t * (1 - x2);
    if (Math.abs(derivative) < 0.000001) break;
    t = THREE.MathUtils.clamp(t - (estimate - x) / derivative, 0, 1);
  }
  const inverse = 1 - t;
  return 3 * inverse * inverse * t * y1 + 3 * inverse * t * t * y2 + t * t * t;
}

function evaluateSceneSettingsAtTime(settings: SceneSettings, time: number) {
  const activeCamera = cameraForTime(settings, time);
  if (!settings.keyframes?.length)
    return activeCamera === settings.camera ? settings : { ...settings, camera: activeCamera };
  const evaluated = structuredClone(settings);
  evaluated.camera = structuredClone(activeCamera);
  let tracks = sceneKeyframeTrackCache.get(settings);
  if (!tracks) {
    tracks = new Map();
    for (const keyframe of settings.keyframes) {
      const keys = tracks.get(keyframe.property) ?? [];
      keys.push(keyframe);
      tracks.set(keyframe.property, keys);
    }
    for (const keys of tracks.values()) keys.sort((a, b) => a.time - b.time);
    sceneKeyframeTrackCache.set(settings, tracks);
  }
  for (const [property, keys] of tracks) {
    const rightIndex = keyframeRightIndex(keys, time);
    const right = keys[rightIndex];
    const left = keys[Math.max(0, right.time > time ? rightIndex - 1 : rightIndex)];
    let value = left.value;
    if (right !== left && left.interpolation !== "step") {
      let alpha = THREE.MathUtils.clamp((time - left.time) / Math.max(0.000001, right.time - left.time), 0, 1);
      if (left.interpolation === "smooth") alpha = alpha * alpha * (3 - 2 * alpha);
      else if (left.interpolation === "bezier") alpha = cubicBezierAt(left.easing, alpha);
      value = THREE.MathUtils.lerp(left.value, right.value, alpha);
    }
    setAnimatedSceneProperty(evaluated, property, value);
  }
  return evaluated;
}

function setAnimatedSceneProperty(settings: SceneSettings, property: string, value: number) {
  if (property.startsWith("light:")) {
    const [, id, field, axis] = property.split(":");
    const light = settings.lights.find((item) => item.id === id);
    if (!light || !field) return;
    const current = (light as unknown as Record<string, unknown>)[field];
    if (Array.isArray(current) && axis !== undefined) current[Number(axis)] = value;
    else (light as unknown as Record<string, unknown>)[field] = value;
    return;
  }
  const [section, field, axis] = property.split(".");
  const target = (settings as unknown as Record<string, unknown>)[section] as Record<string, unknown> | undefined;
  if (!target || !field) return;
  const current = target[field];
  if (Array.isArray(current) && axis !== undefined) current[Number(axis)] = value;
  else target[field] = value;
}

function applyExportFrameSettings(
  renderer: THREE.WebGPURenderer,
  camera: THREE.OrthographicCamera | THREE.PerspectiveCamera,
  settings: SceneSettings,
  width: number,
  height: number,
) {
  renderer.setClearColor(
    settings.background.color,
    settings.renderer.transparentBackground ? settings.background.alpha : 1,
  );
  renderer.toneMapping = toneMappingFrom(settings.renderer.toneMapping);
  renderer.toneMappingExposure = Math.max(0, settings.renderer.exposure);
  renderer.shadowMap.enabled = settings.renderer.shadows;
  renderer.shadowMap.type = shadowTypeFrom(settings.renderer.shadowType);
  camera.position.set(...settings.camera.position);
  camera.up.set(0, 1, 0);
  camera.lookAt(...settings.camera.target);
  camera.near = Math.max(0.0001, settings.camera.near);
  camera.far = Math.max(camera.near + 0.001, settings.camera.far);
  camera.zoom = Math.max(0.001, settings.camera.zoom);
  if (camera instanceof THREE.OrthographicCamera) {
    const halfHeight = Math.max(0.001, settings.camera.orthographicHeight) / 2;
    const aspect = Math.max(1, width) / Math.max(1, height);
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
  } else if (camera instanceof THREE.PerspectiveCamera) {
    camera.aspect = Math.max(1, width) / Math.max(1, height);
    camera.fov = THREE.MathUtils.clamp(settings.camera.fov, 1, 179);
  }
  camera.updateProjectionMatrix();
}

const reusableRenderFrameIndex: RenderFrameIndex = {
  clips: [],
  residentClips: [],
  activeClips: [],
  videoIds: new Set(),
  imageIds: new Set(),
  modelIds: new Set(),
  particleIds: new Set(),
  sceneObjectIds: new Set(),
};

/** THREE-OPT: one reusable frame-local index replaces independent scans and per-frame Set allocation. */
function createRenderFrameIndex(clips: RenderClip[], time: number, focusClipId?: string): RenderFrameIndex {
  const frame = reusableRenderFrameIndex;
  frame.clips = clips;
  frame.residentClips.length = 0;
  frame.activeClips.length = 0;
  frame.videoIds.clear();
  frame.imageIds.clear();
  frame.modelIds.clear();
  frame.particleIds.clear();
  frame.sceneObjectIds.clear();
  for (const clip of clips) {
    const active = focusClipId ? clip.id === focusClipId : time >= clip.start && time < clip.start + clip.duration;
    // A small hysteresis window hides decoder/model startup and avoids churn
    // during short reverse scrubs without pinning every future clip.
    const resident =
      active || (!fullResolutionImages && !focusClipId && clip.start >= time - 1 && clip.start <= time + 5);
    if (!resident) continue;
    frame.residentClips.push(clip);
    if (clip.assetId && mediaRuntimes.get(clip.assetId)?.videoSink) frame.videoIds.add(clip.id);
    if (clip.assetId && imageRuntimes.has(clip.assetId)) frame.imageIds.add(clip.id);
    if (clip.assetId && modelRuntimes.has(clip.assetId)) frame.modelIds.add(clip.id);
    if (clip.particleSystem) frame.particleIds.add(clip.id);
    if (clip.sceneObject) frame.sceneObjectIds.add(clip.sceneObject.id);
    if (active) frame.activeClips.push(clip);
  }
  return frame;
}

function currentRenderTimeline() {
  if (renderTimelineArrayDirty) {
    renderTimelineArray = [...renderTimeline.values()];
    renderTimelineArrayDirty = false;
  }
  return renderTimelineArray;
}

async function preloadTimelineObjects() {
  if (!graphics) return;
  const focusedClip = previewFocusClipId ? renderTimeline.get(previewFocusClipId) : undefined;
  const preloadTime = focusedClip
    ? THREE.MathUtils.clamp(
        lastTimelineTime,
        focusedClip.start,
        Math.max(focusedClip.start, focusedClip.start + focusedClip.duration - 1 / previewFps),
      )
    : lastTimelineTime;
  if (playbackActive) return;
  const clips = evaluateClipsAtTime(currentRenderTimeline(), preloadTime);
  const frame = createRenderFrameIndex(clips, preloadTime, previewFocusClipId);
  await updateTimelineSceneObjects(frame);
  updateImageSurfaces(frame);
  updateModelSurfaces(preloadTime, frame);
  updateParticleSurfaces(preloadTime, frame);
  const { retiredFrames, readyClipIds, samplesToClose } = await updateVideoSurfaces(preloadTime, frame);
  applyTimelineHierarchy(frame.activeClips);
  reportActiveSceneObjectCount();
  deferPreviewFrameRelease(retiredFrames);
  samplesToClose.forEach((sample) => sample?.close());
  for (const ready of readyClipIds) {
    reportedVideoClips.add(ready.clipId);
    send({ type: "video-frame-ready", ...ready });
  }
}

async function renderRealtime(
  time: number,
  capturePreview: boolean,
  clips: RenderClip[] = [],
  focusClipId?: string,
  isCurrent: () => boolean = () => true,
) {
  if (!graphics || !isCurrent()) return { frameMs: 0, videoFramesReady: 0 };
  if (!capturePreview) presentedPreviewFrame.clear();
  const sceneStartedAt = performance.now();
  clips = evaluateClipsAtTime(clips, time);
  const frame = createRenderFrameIndex(clips, time, focusClipId);
  if (cachedPreviewSurface) cachedPreviewSurface.mesh.visible = false;
  await updateTimelineSceneObjects(frame);
  if (!isCurrent()) return { frameMs: 0, videoFramesReady: 0 };
  updateImageSurfaces(frame);
  updateModelSurfaces(time, frame);
  updateParticleSurfaces(time, frame);
  if (frameTiming) frameTiming.sceneMs = performance.now() - sceneStartedAt;
  const decodeStartedAt = performance.now();
  const { retiredFrames, readyClipIds, samplesToClose } = await updateVideoSurfaces(
    time,
    frame,
    playbackActive ? "playback" : "seek",
    isCurrent,
  );
  if (frameTiming) frameTiming.decodeMs = performance.now() - decodeStartedAt;
  try {
    if (!isCurrent()) return { frameMs: 0, videoFramesReady: 0 };
    applyTimelineHierarchy(frame.activeClips);
    reportActiveSceneObjectCount();
    transformHandles?.sync(
      previewView === "camera" && !playbackActive && transformHandleClipId
        ? timelineRoots.get(transformHandleClipId)
        : undefined,
      graphics.previewCamera,
      height,
      `${timelineRevision}:${time}`,
    );
    cameraHandles?.sync(
      graphics.camera,
      graphics.previewCamera,
      height,
      previewView === "inspector",
      cameraHandlesVisible,
    );
    syncTextCaret();
    const pluginStartedAt = performance.now();
    if (frameTiming) frameTiming.sceneMs += pluginStartedAt - decodeStartedAt - frameTiming.decodeMs;
    await pluginRuntime.runFrame({ time, fps: previewFps, mode: playbackActive ? "playback" : "realtime" });
    if (!isCurrent()) return { frameMs: 0, videoFramesReady: 0 };
    if (frameTiming) frameTiming.pluginMs = performance.now() - pluginStartedAt;
    await frameRetirement.waitForSlot();
    if (!isCurrent()) return { frameMs: 0, videoFramesReady: 0 };
    const renderStartedAt = performance.now();
    graphics.render(previewView);
    if (capturePreview && canvas) {
      try {
        // Snapshot before yielding: the WebGPU canvas need not preserve its
        // drawing buffer after presentation or another render/resize.
        const snapshot = new VideoFrame(canvas, { timestamp: Math.round(time * 1_000_000) });
        presentedPreviewFrame.replace(previewFrameKey(time, previewFps), time, snapshot);
      } catch {
        presentedPreviewFrame.clear();
      }
    }
    const renderedAt = performance.now();
    if (frameTiming) frameTiming.submitMs = renderedAt - renderStartedAt;
    // Start at most two upcoming cursors after submitting visible work. Their
    // internal queues own their samples and never mutate Three.js scene objects.
    if (playbackActive) {
      let warmed = 0;
      for (const clip of frame.residentClips) {
        if (warmed >= 2) break;
        if (!clip.assetId || clip.start <= time || !clip.visible) continue;
        const runtime = mediaRuntimes.get(clip.assetId);
        const surface = videoSurfaces.get(clip.id);
        if (!surface || !runtime?.videoSink) continue;
        surface.playbackCursor ??= new SequentialSampleCursor<VideoSample>((start) =>
          runtime.videoSink!.samples(start)[Symbol.asyncIterator](),
        );
        try {
          surface.playbackCursor.prime(Math.max(0, clip.offset));
        } catch {
          surface.playbackCursor.close();
        }
        warmed++;
      }
    }
    for (const ready of readyClipIds) {
      reportedVideoClips.add(ready.clipId);
    }
    return { frameMs: renderedAt - renderStartedAt, videoFramesReady: readyClipIds.length };
  } finally {
    completePreviewPresentation(retiredFrames);
    samplesToClose.forEach((sample) => sample?.close());
  }
}

async function render(
  time: number,
  shouldCache: boolean,
  mode: "realtime" | "playback",
  fps: number,
  focusClipId = previewFocusClipId,
  revision = appliedPreviewRenderRevision,
) {
  const generation = projectGeneration;
  const isCurrent = () => generation === requestedGeneration && revision === previewRenderRevision;
  if (!isCurrent()) return;
  // Internal redraws retain the last started request's revision and time. They
  // must not redraw an old playhead while a newer client request is pending.
  appliedPreviewRenderRevision = revision;
  const focusedClip = focusClipId ? renderTimeline.get(focusClipId) : undefined;
  const clips = currentRenderTimeline();
  const renderTime = focusedClip
    ? THREE.MathUtils.clamp(
        time,
        focusedClip.start,
        Math.max(focusedClip.start, focusedClip.start + focusedClip.duration - 1 / Math.max(1, fps)),
      )
    : time;
  lastTimelineTime = time;
  previewFps = Math.max(1, Math.min(120, fps));
  const wasPlaying = playbackActive;
  playbackActive = mode === "playback";
  if (wasPlaying && !playbackActive) {
    for (const surface of videoSurfaces.values()) {
      surface.playbackCursor?.close();
      surface.playbackCursor = undefined;
    }
  }
  graphics?.setObjectPreviewActive(Boolean(focusClipId));
  graphics?.setPerformanceScale(
    adaptivePreviewQuality.update(
      sceneSettings.renderer.adaptivePreview === true,
      playbackActive,
      latestGpuMs ?? frameTimingLastSubmitMs,
      previewFps,
      performance.now(),
    ),
  );
  if (playbackActive) {
    transformHandles?.sync();
    if (previewView !== "inspector") cameraHandles?.sync();
  }
  if (
    previewView === "camera" &&
    !focusClipId &&
    mode === "playback" &&
    ramPreviewEnabled &&
    !pluginRuntime.hasFrameHooks &&
    (wasPlaying || presentedPreviewFrame.get(previewFrameKey(renderTime, previewFps), renderTime)) &&
    (await renderCachedPreview(renderTime, previewFps, isCurrent))
  ) {
    if (frameTiming) frameTiming.cacheHit = true;
    return { previewSource: "cache" as const };
  }
  if (!isCurrent()) return;
  if (sceneSettings.keyframes?.length || sceneSettings.cameraCuts?.length)
    graphics?.applySettings(evaluateSceneSettingsAtTime(sceneSettings, renderTime));
  const cacheable =
    previewView === "camera" &&
    !focusClipId &&
    ramPreviewEnabled &&
    !pluginRuntime.hasFrameHooks &&
    (playbackActive || (!transformHandleClipId && !textCaretState?.clipId));
  const { frameMs, videoFramesReady } = await renderRealtime(
    renderTime,
    cacheable && (shouldCache || playbackActive),
    clips,
    focusClipId,
    isCurrent,
  );
  if (!isCurrent()) {
    presentedPreviewFrame.clear();
    return;
  }
  // Encode the immutable snapshot of this submission, never re-read the canvas
  // after an await. Keep one uncompressed stopped frame for identical resume.
  const spentMs =
    (frameTiming?.submitMs ?? frameMs) +
    (frameTiming?.decodeMs ?? 0) +
    (frameTiming?.sceneMs ?? 0) +
    (frameTiming?.pluginMs ?? 0) +
    (frameTiming?.queueMs ?? 0);
  const spareBudget =
    !playbackActive || Math.max(spentMs, latestGpuMs ?? 0) + lastPreviewCaptureMs < (1000 / previewFps) * 0.65;
  const snapshot = presentedPreviewFrame.get(previewFrameKey(renderTime, previewFps), renderTime);
  if (cacheable && spareBudget && (shouldCache || playbackActive) && snapshot) {
    const captureStartedAt = performance.now();
    if (encodePreviewFrame(snapshot, renderTime, previewFps))
      lastPreviewCaptureMs = performance.now() - captureStartedAt;
  }
  if (playbackActive) presentedPreviewFrame.clear();
  return { previewSource: "realtime" as const, ...(videoFramesReady ? { videoFramesReady } : {}) };
}

function detachAssetInstances(assetId: string) {
  bufferedAssets.delete(assetId);
  graphics?.invalidateTextures();
  evictTimelineThumbnails(assetId);
  audioWaveformCache.delete(assetId);
  mediaRuntimes.delete(assetId);
  thumbnailMediaRuntimes.delete(assetId);
  waveformMediaRuntimes.delete(assetId);
  for (const [clipId, surface] of videoSurfaces) if (surface.assetId === assetId) removeVideoSurface(clipId);

  for (const [clipId, surface] of imageSurfaces) if (surface.assetId === assetId) removeImageSurface(clipId);
  imageRuntimes.delete(assetId);

  for (const [clipId, surface] of modelSurfaces) if (surface.assetId === assetId) removeModelSurface(clipId);
  modelRuntimes.delete(assetId);
}

function sendMediaBufferState(state = mediaBuffer.state()) {
  const memory = rebalanceMemory(state);
  const signature = JSON.stringify([state, memory]);
  if (signature === lastMediaBufferStatus) return;
  lastMediaBufferStatus = signature;
  send({ type: "media-buffer-state", ...state, ...memory });
}

function reconcileMediaBuffer() {
  sendMediaBufferState(mediaBuffer.reconcile());
}

type AssetPublication = (publish: () => void) => void;
const publishAssetNow: AssetPublication = (publish) => publish();
const pendingAssetPublications = new Map<string, () => void>();
const assetPreparationLane = new AsyncMessageLane<{ assetId: string; generation: number }>(
  async ({ assetId, generation }) => {
    if (generation !== requestedGeneration || !mediaBuffer.has(assetId)) return;
    const release = mediaBuffer.retain(assetId);
    const operation = hydrateBufferedAsset(assetId, (publish) => {
      pendingAssetPublications.set(assetId, () => {
        if (generation !== requestedGeneration || !mediaBuffer.has(assetId)) return;
        publish();
        invalidatePreviewCache();
      });
    })
      .then(() => {
        if (generation === requestedGeneration) enqueueMessage({ type: "media-buffer-ready", assetId, generation });
      })
      .catch((error) => {
        if (generation === requestedGeneration) send({ type: "error", message: String(error) });
      })
      .finally(() => {
        release();
        backgroundOperations.delete(operation);
      });
    backgroundOperations.add(operation);
    await operation;
  },
  2,
);
function flushAssetPublications() {
  for (const publish of pendingAssetPublications.values()) publish();
  pendingAssetPublications.clear();
}

async function hydrateBufferedAsset(assetId: string, publish: AssetPublication = publishAssetNow) {
  const registration = bufferedAssets.get(assetId);
  if (!registration) throw new Error(`メディア ${assetId} の登録情報がありません`);
  if (registration.kind === "media") await hydrateMedia(assetId, publish);
  else if (registration.kind === "image") {
    if (registration.svg) await hydrateSvgImage(assetId, registration.svg, publish);
    else await hydrateImage(assetId, publish);
  } else await hydrateModel(assetId, publish);
}

async function loadRequestedMediaBufferAsset(message: Extract<EngineRequest, { type: "media-buffer-load" }>) {
  const registration = bufferedAssets.get(message.assetId) ?? {
    kind:
      message.kind === "image"
        ? ("image" as const)
        : message.kind === "model"
          ? ("model" as const)
          : ("media" as const),
    source: message.source,
  };
  registration.source = message.source;
  registration.svg = message.svg;
  await mediaBuffer.load(message.assetId, message.source, message.file, message.initFile);
  bufferedAssets.set(message.assetId, registration);
  assetPreparationLane.enqueue({ assetId: message.assetId, generation: requestedGeneration });
}

async function hydrateMedia(assetId: string, publish: AssetPublication = publishAssetNow) {
  const runtime = await mediaBuffer.instantiate<MediaRuntime>(
    assetId,
    "mediabunny-input",
    async (workerSource) => {
      const { input, initInput } = createMediaInput(workerSource);
      try {
        if (!(await input.canRead())) throw new Error("未対応のメディア形式です");
        const [durationFromMetadata, video, audio] = await Promise.all([
          input.getDurationFromMetadata(),
          input.getPrimaryVideoTrack(),
          input.getPrimaryAudioTrack(),
        ]);
        const duration = durationFromMetadata ?? (await input.computeDuration());
        const codec = video ? await video.getCodec() : audio ? await audio.getCodec() : undefined;
        const [mediaWidth, mediaHeight] = video
          ? await Promise.all([video.getDisplayWidth(), video.getDisplayHeight()])
          : [undefined, undefined];
        return {
          input,
          initInput,
          videoSink: video ? new VideoSampleSink(video) : undefined,
          audioSink: audio ? new AudioSampleSink(audio) : undefined,
          duration,
          width: mediaWidth,
          height: mediaHeight,
          codec: codec ?? undefined,
          hasAudio: Boolean(audio),
        };
      } catch (error) {
        input.dispose();
        initInput?.dispose();
        throw error;
      }
    },
    disposeMediaRuntime,
  );
  publish(() => {
    if (mediaBuffer.getInstance(assetId, "mediabunny-input") === runtime) mediaRuntimes.set(assetId, runtime);
  });
  return {
    duration: runtime.duration,
    width: runtime.width,
    height: runtime.height,
    codec: runtime.codec,
    hasAudio: runtime.hasAudio,
    sourceProfile: mediaBuffer.open(assetId).profile,
  };
}

async function getThumbnailMediaRuntime(assetId: string) {
  const existing = thumbnailMediaRuntimes.get(assetId);
  if (existing) return existing;
  const runtime = await mediaBuffer.instantiate<MediaRuntime>(
    assetId,
    "mediabunny-thumbnail-input",
    async (workerSource) => {
      const { input, initInput } = createMediaInput(workerSource);
      try {
        if (!(await input.canRead())) throw new Error("未対応のメディア形式です");
        const video = await input.getPrimaryVideoTrack();
        if (!video) throw new Error("タイムライン用サムネイルを生成できる映像がありません");
        const duration = (await input.getDurationFromMetadata()) ?? (await input.computeDuration());
        return {
          input,
          initInput,
          videoSink: new VideoSampleSink(video),
          duration,
          width: await video.getDisplayWidth(),
          height: await video.getDisplayHeight(),
          codec: (await video.getCodec()) ?? undefined,
          hasAudio: false,
        };
      } catch (error) {
        input.dispose();
        initInput?.dispose();
        throw error;
      }
    },
    disposeMediaRuntime,
  );
  thumbnailMediaRuntimes.set(assetId, runtime);
  return runtime;
}

async function getWaveformMediaRuntime(assetId: string) {
  const existing = waveformMediaRuntimes.get(assetId);
  if (existing) return existing;
  const runtime = await mediaBuffer.instantiate<MediaRuntime>(
    assetId,
    "mediabunny-waveform-input",
    async (workerSource) => {
      const { input, initInput } = createMediaInput(workerSource);
      try {
        if (!(await input.canRead())) throw new Error("未対応のメディア形式です");
        const audio = await input.getPrimaryAudioTrack();
        if (!audio) throw new Error("音声波形を生成できるトラックがありません");
        return {
          input,
          initInput,
          audioSink: new AudioSampleSink(audio),
          duration: (await input.getDurationFromMetadata()) ?? (await input.computeDuration()),
          codec: (await audio.getCodec()) ?? undefined,
          hasAudio: true,
        };
      } catch (error) {
        input.dispose();
        initInput?.dispose();
        throw error;
      }
    },
    disposeMediaRuntime,
  );
  waveformMediaRuntimes.set(assetId, runtime);
  return runtime;
}

async function inspectMedia(message: Extract<EngineRequest, { type: "inspect-media" }>) {
  await mediaBuffer.load(message.assetId, message.source, message.file, message.initFile);
  bufferedAssets.set(message.assetId, { kind: "media", source: message.source });
  const info = await hydrateMedia(message.assetId);
  send({ type: "media-info", requestId: message.requestId, ...info });
  reconcileMediaBuffer();
}

function releaseMedia(assetId: string) {
  mediaBuffer.release(assetId);
  bufferedAssets.delete(assetId);
  sendMediaBufferState();
}

async function decodeAudioPreview(message: Extract<EngineRequest, { type: "decode-audio-preview" }>) {
  const generation = requestedGeneration;
  const release = mediaBuffer.retain(message.assetId);
  try {
    let sink = mediaRuntimes.get(message.assetId)?.audioSink;
    if (!sink && bufferedAssets.get(message.assetId)?.kind === "media") {
      // Audio can arrive while a resident file is still being prepared. Share
      // that pending input without publishing scene state from this background lane.
      await hydrateMedia(message.assetId, (publish) => {
        pendingAssetPublications.set(message.assetId, () => {
          if (generation === requestedGeneration) publish();
        });
      });
      sink = mediaBuffer.getInstance<MediaRuntime>(message.assetId, "mediabunny-input")?.audioSink;
    }
    if (generation !== requestedGeneration) throw new DOMException("Project changed", "AbortError");
    if (!sink) throw new Error("このメディアに再生可能な音声トラックがありません");
    const chunks: Array<{ timestamp: number; duration: number; sampleRate: number; channels: ArrayBuffer[] }> = [];
    const transfers: ArrayBuffer[] = [];
    for await (const sample of sink.samples(message.startTime, message.endTime)) {
      try {
        if (generation !== requestedGeneration) throw new DOMException("Project changed", "AbortError");
        const channels: ArrayBuffer[] = [];
        for (let planeIndex = 0; planeIndex < sample.numberOfChannels; planeIndex++) {
          const buffer = new ArrayBuffer(sample.allocationSize({ planeIndex, format: "f32-planar" }));
          sample.copyTo(buffer, { planeIndex, format: "f32-planar" });
          channels.push(buffer);
          transfers.push(buffer);
        }
        chunks.push({
          timestamp: sample.timestamp,
          duration: sample.duration,
          sampleRate: sample.sampleRate,
          channels,
        });
      } finally {
        sample.close();
      }
    }
    send({ type: "audio-preview-data", requestId: message.requestId, chunks }, transfers);
  } finally {
    if (release()) sendMediaBufferState();
  }
}

async function createMediaThumbnail(message: Extract<EngineRequest, { type: "media-thumbnail" }>) {
  const release = mediaBuffer.retain(message.assetId);
  try {
    assertThumbnailRequestActive(message.requestId);
    if (message.timeline) {
      const blob = await getTimelineThumbnailBlob(
        message.assetId,
        message.time,
        message.timeline.width,
        message.timeline.height,
        true,
        message.requestId,
      );
      assertThumbnailRequestActive(message.requestId);
      const bitmap = await createImageBitmap(blob);
      sendThumbnailBitmap(message.requestId, bitmap);
      return;
    }
    const image = imageRuntimes.get(message.assetId);
    if (image) {
      const bitmap = await createImageBitmap(image.bitmap);
      sendThumbnailBitmap(message.requestId, bitmap);
      return;
    }
    const runtime = mediaRuntimes.get(message.assetId);
    if (!runtime) throw new Error("メディアを読み込んでからサムネイルを生成してください");
    if (runtime.videoSink) {
      // Share the bounded WebP cache with timeline thumbnails. Quantizing hover
      // previews to 10 fps avoids repeating seek/decode work for near-identical
      // frames when an item leaves and re-enters the viewport.
      const time = Math.round(Math.max(0, Math.min(message.time, Math.max(0, runtime.duration - 0.001))) * 10) / 10;
      const blob = await getTimelineThumbnailBlob(message.assetId, time, 160, 90, false, message.requestId);
      assertThumbnailRequestActive(message.requestId);
      const bitmap = await createImageBitmap(blob);
      sendThumbnailBitmap(message.requestId, bitmap);
      return;
    }
    if (runtime.audioSink) {
      const cached = audioWaveformCache.get(message.assetId);
      if (cached) {
        send({ type: "media-thumbnail", requestId: message.requestId, peaks: cached });
        return;
      }
      const waveformRuntime = await getWaveformMediaRuntime(message.assetId);
      if (!waveformRuntime.audioSink) throw new Error("音声波形を生成できるトラックがありません");
      const peakCount = audioWaveformPeakCount(waveformRuntime.duration);
      const peaks = Array.from({ length: peakCount }, () => 0);
      let decodedFrames = 0;
      for await (const sample of waveformRuntime.audioSink.samples()) {
        try {
          assertThumbnailRequestActive(message.requestId);
          if (!sample.numberOfFrames) continue;
          const data = new Float32Array(
            sample.allocationSize({ planeIndex: 0, format: "f32" }) / Float32Array.BYTES_PER_ELEMENT,
          );
          sample.copyTo(data, { planeIndex: 0, format: "f32" });
          decodedFrames += sample.numberOfFrames;
          accumulateAudioWaveformPeaks(
            peaks,
            waveformRuntime.duration,
            data,
            sample.numberOfFrames,
            sample.numberOfChannels,
            sample.sampleRate,
            sample.timestamp,
          );
        } finally {
          sample.close();
        }
      }
      if (!decodedFrames) throw new Error("音声波形を取得できませんでした");
      assertThumbnailRequestActive(message.requestId);
      audioWaveformCache.delete(message.assetId);
      audioWaveformCache.set(message.assetId, peaks);
      while ([...audioWaveformCache.values()].reduce((bytes, entry) => bytes + entry.length * 8, 0) > 8 * 1024 * 1024)
        audioWaveformCache.delete(audioWaveformCache.keys().next().value!);
      send({ type: "media-thumbnail", requestId: message.requestId, peaks });
      return;
    }
    throw new Error("サムネイルを生成できるトラックがありません");
  } finally {
    if (release()) sendMediaBufferState();
  }
}

async function getTimelineThumbnailBlob(
  assetId: string,
  requestedTime: number,
  requestedWidth: number,
  requestedHeight: number,
  dedicatedVideoRuntime = false,
  requestId?: string,
) {
  const release = mediaBuffer.retain(assetId);
  try {
    let image = imageRuntimes.get(assetId);
    if (!image && bufferedAssets.get(assetId)?.kind === "image" && !bufferedAssets.get(assetId)?.svg) {
      await hydrateImage(assetId);
      image = imageRuntimes.get(assetId);
    }
    const runtime = image
      ? undefined
      : dedicatedVideoRuntime
        ? await getThumbnailMediaRuntime(assetId)
        : mediaRuntimes.get(assetId);
    if (!image && !runtime?.videoSink) throw new Error("タイムライン用サムネイルを生成できる映像がありません");
    const time = image ? 0 : Math.max(0, Math.min(requestedTime, Math.max(0, (runtime?.duration ?? 0) - 0.001)));
    const width = Math.max(1, Math.min(512, Math.round(requestedWidth)));
    const height = Math.max(1, Math.min(256, Math.round(requestedHeight)));
    const revision = timelineThumbnailAssetRevisions.get(assetId) ?? 0;
    const key = `${assetId}:${revision}:${time.toFixed(6)}:${width}x${height}`;
    const cached = timelineThumbnailCache.get(key);
    if (cached) {
      timelineThumbnailCache.delete(key);
      timelineThumbnailCache.set(key, cached);
      return cached.blob;
    }
    const blob = await encodeTimelineThumbnail(image?.bitmap, runtime, time, width, height, requestId);
    if ((timelineThumbnailAssetRevisions.get(assetId) ?? 0) === revision) {
      timelineThumbnailCache.set(key, { assetId, blob });
      timelineThumbnailCacheBytes += blob.size;
      trimTimelineThumbnailCache();
    }
    return blob;
  } finally {
    if (release()) sendMediaBufferState();
  }
}

function assertThumbnailRequestActive(requestId: string) {
  if (canceledThumbnailRequests.has(requestId)) throw new DOMException("Thumbnail canceled", "AbortError");
}

function sendThumbnailBitmap(requestId: string, bitmap: ImageBitmap) {
  if (canceledThumbnailRequests.has(requestId)) {
    bitmap.close();
    throw new DOMException("Thumbnail canceled", "AbortError");
  }
  send({ type: "media-thumbnail", requestId, bitmap }, [bitmap]);
}

async function encodeTimelineThumbnail(
  image: ImageBitmap | undefined,
  runtime: MediaRuntime | undefined,
  time: number,
  width: number,
  height: number,
  requestId?: string,
) {
  let raster: ImageBitmap | VideoFrame | undefined = image;
  let sample: Awaited<ReturnType<VideoSampleSink["getSample"]>> | null = null;
  try {
    if (!raster && runtime?.videoSink) {
      let requestedSampleError: unknown;
      try {
        sample = await runtime.videoSink.getSample(time);
      } catch (error) {
        requestedSampleError = error;
      }
      if (requestId) assertThumbnailRequestActive(requestId);
      if (!sample) {
        try {
          const samples = runtime.videoSink.samples();
          const first = await samples.next();
          sample = first.done ? null : first.value;
          await samples.return(undefined);
        } catch (error) {
          throw requestedSampleError ?? error;
        }
        if (requestId) assertThumbnailRequestActive(requestId);
      }
      if (!sample) {
        if (requestedSampleError) throw requestedSampleError;
        throw new Error("動画フレームを取得できませんでした");
      }
      raster = sample.toVideoFrame();
    }
    if (!raster) throw new Error("タイムライン用サムネイルを生成できませんでした");
    if (requestId) assertThumbnailRequestActive(requestId);
    const sourceWidth = raster instanceof VideoFrame ? raster.displayWidth : raster.width;
    const sourceHeight = raster instanceof VideoFrame ? raster.displayHeight : raster.height;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("タイムライン用OffscreenCanvasを作成できませんでした");
    const scale = Math.max(width / Math.max(1, sourceWidth), height / Math.max(1, sourceHeight));
    const targetWidth = sourceWidth * scale;
    const targetHeight = sourceHeight * scale;
    context.drawImage(raster, (width - targetWidth) / 2, (height - targetHeight) / 2, targetWidth, targetHeight);
    if (requestId) assertThumbnailRequestActive(requestId);
    const blob = await canvas.convertToBlob({ type: "image/webp", quality: TIMELINE_THUMBNAIL_WEBP_QUALITY });
    if (requestId) assertThumbnailRequestActive(requestId);
    if (blob.type !== "image/webp") throw new Error("WebPエンコーダーを利用できません");
    return blob;
  } finally {
    if (raster instanceof VideoFrame) raster.close();
    sample?.close();
  }
}

function trimTimelineThumbnailCache() {
  while (timelineThumbnailCacheBytes > TIMELINE_THUMBNAIL_CACHE_MAX_BYTES && timelineThumbnailCache.size) {
    const oldestKey = timelineThumbnailCache.keys().next().value!;
    const oldest = timelineThumbnailCache.get(oldestKey)!;
    timelineThumbnailCacheBytes -= oldest.blob.size;
    timelineThumbnailCache.delete(oldestKey);
  }
}

function evictTimelineThumbnails(assetId: string) {
  timelineThumbnailAssetRevisions.set(assetId, (timelineThumbnailAssetRevisions.get(assetId) ?? 0) + 1);
  for (const [key, entry] of timelineThumbnailCache) {
    if (entry.assetId !== assetId) continue;
    timelineThumbnailCacheBytes -= entry.blob.size;
    timelineThumbnailCache.delete(key);
  }
}

async function createHdrPreviewBitmap(texture: THREE.DataTexture) {
  const image = texture.image as { data: ArrayLike<number>; width: number; height: number };
  const { data, width, height } = image;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const channels = Math.max(1, Math.floor(data.length / Math.max(1, width * height)));
  const read = (index: number) => {
    const value = Number(data[index] ?? 0);
    if (texture.type === THREE.HalfFloatType) return THREE.DataUtils.fromHalfFloat(value);
    if (texture.type === THREE.UnsignedByteType) return value / 255;
    return value;
  };
  for (let pixel = 0; pixel < width * height; pixel++) {
    const source = pixel * channels;
    const target = pixel * 4;
    pixels[target] = linearHdrToByte(read(source));
    pixels[target + 1] = linearHdrToByte(read(source + Math.min(1, channels - 1)));
    pixels[target + 2] = linearHdrToByte(read(source + Math.min(2, channels - 1)));
    pixels[target + 3] = channels > 3 ? Math.round(THREE.MathUtils.clamp(read(source + 3), 0, 1) * 255) : 255;
  }
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("HDR画像変換用のOffscreenCanvas 2Dコンテキストを作成できません");
  context.putImageData(new ImageData(pixels, width, height), 0, 0);
  return createImageBitmap(canvas);
}

function linearHdrToByte(value: number) {
  const linear = Math.max(0, Number.isFinite(value) ? value : 0);
  const mapped = THREE.MathUtils.clamp(
    (linear * (2.51 * linear + 0.03)) / (linear * (2.43 * linear + 0.59) + 0.14),
    0,
    1,
  );
  const srgb = mapped <= 0.0031308 ? mapped * 12.92 : 1.055 * mapped ** (1 / 2.4) - 0.055;
  return Math.round(THREE.MathUtils.clamp(srgb, 0, 1) * 255);
}

async function hydrateImage(assetId: string, publish: AssetPublication = publishAssetNow) {
  const fullResolution = fullResolutionImages;
  const previous = imageRuntimes.get(assetId);
  if (publish === publishAssetNow && previous && previous.fullResolution !== fullResolution) {
    for (const [clipId, surface] of imageSurfaces) if (surface.assetId === assetId) removeImageSurface(clipId);
    imageRuntimes.delete(assetId);
    mediaBuffer.releaseInstance(assetId, "three-image");
  }
  const registration = bufferedAssets.get(assetId);
  if (!registration) throw new Error("画像の登録情報がありません");
  if (publish === publishAssetNow) {
    for (const [clipId, surface] of modelSurfaces) if (surface.assetId === assetId) removeModelSurface(clipId);
    modelRuntimes.delete(assetId);
    mediaBuffer.releaseInstance(assetId, "three-svg");
  }
  const extension = registration.source.name.split(".").pop()?.toLowerCase();
  const runtime = await mediaBuffer.instantiate<ImageRuntime>(
    assetId,
    "three-image",
    async (workerSource) => {
      let bitmap: ImageBitmap;
      let bitmapFlipY = true;
      let sourceTexture: THREE.Texture | undefined;
      let originalWidth = 1,
        originalHeight = 1;
      const maxSide = fullResolution
        ? Infinity
        : Math.max(512, Math.min(2048, Math.max(width, height) * dpr * sceneSettings.renderer.previewScale));
      if (extension === "hdr" || extension === "exr") {
        const bytes = await workerSource.readAll();
        sourceTexture =
          extension === "hdr"
            ? new RGBELoader().createDataTexture(bytes.buffer)
            : new EXRLoader().createDataTexture(bytes.buffer);
        const image = sourceTexture.image as { data: any; width: number; height: number };
        originalWidth = image.width;
        originalHeight = image.height;
        const fitted = fitImageSize(image.width, image.height, maxSide);
        if (fitted.width !== image.width || fitted.height !== image.height) {
          const channels = image.data.length / (image.width * image.height);
          const reduced = new image.data.constructor(fitted.width * fitted.height * channels);
          for (let y = 0; y < fitted.height; y++)
            for (let x = 0; x < fitted.width; x++) {
              const from =
                (Math.floor((y * image.height) / fitted.height) * image.width +
                  Math.floor((x * image.width) / fitted.width)) *
                channels;
              for (let c = 0; c < channels; c++) reduced[(y * fitted.width + x) * channels + c] = image.data[from + c];
            }
          sourceTexture.image = { data: reduced, width: fitted.width, height: fitted.height };
        }
        bitmap = await createHdrPreviewBitmap(sourceTexture as THREE.DataTexture);
        bitmapFlipY = sourceTexture.flipY;
      } else {
        const decoded = await decodeRasterImage(workerSource.blob, maxSide);
        bitmap = decoded.bitmap;
        originalWidth = decoded.width;
        originalHeight = decoded.height;
      }

      return {
        fullResolution,
        bitmap,
        bitmapFlipY,
        sourceTexture,
        textures: new Map(),
        width: originalWidth,
        height: originalHeight,
        codec: extension?.toUpperCase() || registration.source.type || "image",
      };
    },
    (value) => {
      for (const texture of value.textures.values()) texture.dispose();
      value.textures.clear();
      value.bitmap.close();
      value.sourceTexture?.dispose();
    },
  );
  publish(() => {
    if (mediaBuffer.getInstance(assetId, "three-image") !== runtime) return;
    imageRuntimes.set(assetId, runtime);
    graphics?.invalidateTextures();
    graphics?.applySettings(sceneSettings);
  });
  return {
    duration: 0,
    width: runtime.width,
    height: runtime.height,
    codec: runtime.codec,
    sourceProfile: mediaBuffer.open(assetId).profile,
  };
}

async function inspectImage(message: Extract<EngineRequest, { type: "inspect-image" }>) {
  await mediaBuffer.load(message.assetId, message.source, message.file);
  bufferedAssets.set(message.assetId, { kind: "image", source: message.source, svg: message.svg });
  const info = message.svg ? await hydrateSvgImage(message.assetId, message.svg) : await hydrateImage(message.assetId);
  send({ type: "media-info", requestId: message.requestId, ...info });
  reconcileMediaBuffer();
}

async function hydrateSvgImage(assetId: string, svg: SvgAssetSpec, publish: AssetPublication = publishAssetNow) {
  if (publish === publishAssetNow) {
    for (const [clipId, surface] of imageSurfaces) if (surface.assetId === assetId) removeImageSurface(clipId);
    imageRuntimes.delete(assetId);
    mediaBuffer.releaseInstance(assetId, "three-image");
  }
  const runtime = await mediaBuffer.instantiate<ModelRuntime>(
    assetId,
    "three-svg",
    async () => {
      const scene = new THREE.Group();
      scene.name = `svg:${assetId}`;
      const parts = [...svg.meshes].sort((a, b) => a.renderOrder - b.renderOrder);
      const combined = combineSvgMeshParts(parts);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(combined.positions, 3));
      geometry.setIndex(combined.indices);
      for (const group of combined.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      const materials = parts.map((spec) => {
        const material = new THREE.MeshBasicMaterial({
          color: spec.color,
          opacity: spec.opacity,
          // A single transparent queue preserves SVG fill/stroke painter order,
          // including opaque parts adjacent to translucent parts.
          transparent: true,
          depthTest: true,
          depthWrite: true,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        material.userData.gfxBaseOpacity = spec.opacity;
        material.userData.gfxBaseColor = spec.color;
        material.userData.gfxSvgMaterial = true;
        material.forceSinglePass = true;
        return material;
      });
      const mesh = new THREE.Mesh(geometry, materials);
      mesh.name = `svg-parts:${assetId}`;
      mesh.renderOrder = 0;
      scene.add(mesh);
      return { scene, animations: [], boneNames: [], duration: 0 };
    },
    disposeModelRuntime,
  );
  publish(() => {
    if (mediaBuffer.getInstance(assetId, "three-svg") === runtime) modelRuntimes.set(assetId, runtime);
  });
  graphics?.applySettings(sceneSettings);
  return {
    duration: 0,
    width: svg.width,
    height: svg.height,
    codec: "SVG",
    sourceProfile: mediaBuffer.open(assetId).profile,
  };
}

function disposeModelRuntime(runtime: ModelRuntime) {
  const textures = new Set<THREE.Texture>();
  runtime.scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
      material.dispose();
    }
  });
  for (const texture of textures) {
    texture.dispose();
    (texture.image as ImageBitmap | undefined)?.close?.();
  }
  runtime.scene.clear();
}

async function hydrateModel(assetId: string, publish: AssetPublication = publishAssetNow) {
  const runtime = await mediaBuffer.instantiate<ModelRuntime>(
    assetId,
    "three-gltf",
    async (workerSource) => {
      const bytes = await workerSource.readAll();
      const first = bytes.find((value) => value > 0x20);
      const source: string | ArrayBuffer = first === 0x7b ? new TextDecoder().decode(bytes) : bytes.buffer;
      const gltf = await new GLTFLoader().parseAsync(source, "");
      gltf.animations.forEach((animation, index) => {
        if (!animation.name) animation.name = `Animation ${index + 1}`;
      });
      const scene = gltf.scene;
      scene.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(scene);
      if (!bounds.isEmpty()) {
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        const normalization = 3 / Math.max(0.001, size.x, size.y, size.z);
        scene.position.sub(center);
        scene.scale.setScalar(normalization);
        scene.updateMatrixWorld(true);
      }
      return {
        scene,
        animations: gltf.animations,
        boneNames: collectModelBoneNames(scene),
        duration: gltf.animations.reduce((maximum, animation) => Math.max(maximum, animation.duration), 0),
      };
    },
    disposeModelRuntime,
  );
  publish(() => {
    if (mediaBuffer.getInstance(assetId, "three-gltf") === runtime) modelRuntimes.set(assetId, runtime);
  });
  return {
    duration: runtime.duration || 5,
    codec: "glTF 2.0",
    animationNames: runtime.animations.map((animation, index) => animation.name || `Animation ${index + 1}`),
    boneNames: runtime.boneNames,
    sourceProfile: mediaBuffer.open(assetId).profile,
  };
}

async function inspectModel(message: Extract<EngineRequest, { type: "inspect-model" }>) {
  await mediaBuffer.load(message.assetId, message.source, message.file);
  bufferedAssets.set(message.assetId, { kind: "model", source: message.source });
  const info = await hydrateModel(message.assetId);
  send({ type: "media-info", requestId: message.requestId, ...info });
  reconcileMediaBuffer();
}

interface ExportAudioCursor {
  clip: RenderClip;
  iterator: AsyncGenerator<AudioSample, void, unknown>;
  sample: AudioSample | null;
  planes: Float32Array[];
  outputStart: number;
  outputEnd: number;
  done: boolean;
  released?: boolean;
  dsp?: ExportAudioDspState;
  processedLeft: number;
  processedRight: number;
}

interface ExportAudioDspState {
  spec: AudioProcessingSpec;
  delayLeft: Float32Array;
  delayRight: Float32Array;
  delayIndex: number;
  reverbLeft: Float32Array;
  reverbRight: Float32Array;
  reverbIndex: number;
  lowLeft: number;
  lowRight: number;
  highLeft: number;
  highRight: number;
  highPassLeft: number;
  highPassRight: number;
  previousLeft: number;
  previousRight: number;
  highBandLeft: number;
  highBandRight: number;
  highPassAlpha: number;
  lowPassAlpha: number;
  lowAlpha: number;
  highBandAlpha: number;
  lowGain: number;
  midGain: number;
  highGain: number;
  threshold: number;
  compressorGainLeft: number;
  compressorGainRight: number;
  compressorAttackCoefficient: number;
  compressorReleaseCoefficient: number;
  delayFrames: number;
  reverbFeedback: number;
  reverbMix: number;
  delayMix: number;
  dry: number;
}

const DEFAULT_AUDIO_PROCESSING: AudioProcessingSpec = {
  enabled: true,
  fadeIn: 0,
  fadeOut: 0,
  lowCutHz: 20,
  highCutHz: 20_000,
  lowShelfDb: 0,
  midPeakDb: 0,
  midFrequencyHz: 1_000,
  highShelfDb: 0,
  compressorThresholdDb: -24,
  compressorRatio: 1,
  compressorAttack: 0.003,
  compressorRelease: 0.25,
  reverbMix: 0,
  reverbDecay: 1.8,
  delayMix: 0,
  delayTime: 0.25,
  delayFeedback: 0.25,
};

function processExportAudio(
  cursor: ExportAudioCursor,
  left: number,
  right: number,
  timelineTime: number,
  sampleRate: number,
) {
  if (cursor.clip.audioProcessing?.enabled === false) {
    cursor.processedLeft = left;
    cursor.processedRight = right;
    return;
  }
  if (!cursor.dsp) {
    const spec = { ...DEFAULT_AUDIO_PROCESSING, ...cursor.clip.audioProcessing };
    const dt = 1 / sampleRate;
    const reverbMix = Math.max(0, Math.min(1, spec.reverbMix / 100));
    const delayMix = Math.max(0, Math.min(1, spec.delayMix / 100));
    cursor.dsp = {
      spec,
      delayLeft: new Float32Array(sampleRate * 2),
      delayRight: new Float32Array(sampleRate * 2),
      delayIndex: 0,
      reverbLeft: new Float32Array(Math.max(1, Math.floor(sampleRate * 0.043))),
      reverbRight: new Float32Array(Math.max(1, Math.floor(sampleRate * 0.047))),
      reverbIndex: 0,
      lowLeft: 0,
      lowRight: 0,
      highLeft: 0,
      highRight: 0,
      highPassLeft: 0,
      highPassRight: 0,
      previousLeft: 0,
      previousRight: 0,
      highBandLeft: 0,
      highBandRight: 0,
      highPassAlpha: 1 / (1 + 2 * Math.PI * Math.max(10, spec.lowCutHz) * dt),
      lowPassAlpha: 1 - Math.exp(-2 * Math.PI * Math.min(22_000, Math.max(20, spec.highCutHz)) * dt),
      lowAlpha: 1 - Math.exp(-2 * Math.PI * 250 * dt),
      highBandAlpha: 1 - Math.exp(-2 * Math.PI * Math.max(500, spec.midFrequencyHz * 2) * dt),
      lowGain: 10 ** (spec.lowShelfDb / 20),
      midGain: 10 ** (spec.midPeakDb / 20),
      highGain: 10 ** (spec.highShelfDb / 20),
      threshold: 10 ** (spec.compressorThresholdDb / 20),
      compressorGainLeft: 1,
      compressorGainRight: 1,
      compressorAttackCoefficient: Math.exp(-1 / Math.max(1, spec.compressorAttack * sampleRate)),
      compressorReleaseCoefficient: Math.exp(-1 / Math.max(1, spec.compressorRelease * sampleRate)),
      delayFrames: Math.max(1, Math.min(sampleRate * 2 - 1, Math.floor(spec.delayTime * sampleRate))),
      reverbFeedback: Math.max(0.15, Math.min(0.92, 1 - 0.12 / Math.max(0.1, spec.reverbDecay))),
      reverbMix,
      delayMix,
      dry: 1 - Math.max(reverbMix, delayMix) * 0.35,
    };
  }
  const dsp = cursor.dsp;
  const spec = dsp.spec;
  dsp.highPassLeft = dsp.highPassAlpha * (dsp.highPassLeft + left - dsp.previousLeft);
  dsp.highPassRight = dsp.highPassAlpha * (dsp.highPassRight + right - dsp.previousRight);
  dsp.previousLeft = left;
  dsp.previousRight = right;
  left = dsp.highPassLeft;
  right = dsp.highPassRight;
  dsp.highLeft += (left - dsp.highLeft) * dsp.lowPassAlpha;
  dsp.highRight += (right - dsp.highRight) * dsp.lowPassAlpha;
  left = dsp.highLeft;
  right = dsp.highRight;
  dsp.lowLeft += (left - dsp.lowLeft) * dsp.lowAlpha;
  dsp.lowRight += (right - dsp.lowRight) * dsp.lowAlpha;
  dsp.highBandLeft += (left - dsp.highBandLeft) * dsp.highBandAlpha;
  dsp.highBandRight += (right - dsp.highBandRight) * dsp.highBandAlpha;
  left =
    dsp.lowLeft * dsp.lowGain +
    (dsp.highBandLeft - dsp.lowLeft) * dsp.midGain +
    (left - dsp.highBandLeft) * dsp.highGain;
  right =
    dsp.lowRight * dsp.lowGain +
    (dsp.highBandRight - dsp.lowRight) * dsp.midGain +
    (right - dsp.highBandRight) * dsp.highGain;
  const compressedLeft = compressorTargetGain(left, dsp.threshold, spec.compressorRatio);
  const compressedRight = compressorTargetGain(right, dsp.threshold, spec.compressorRatio);
  dsp.compressorGainLeft = smoothCompressorGain(dsp.compressorGainLeft, compressedLeft, dsp);
  dsp.compressorGainRight = smoothCompressorGain(dsp.compressorGainRight, compressedRight, dsp);
  left *= dsp.compressorGainLeft;
  right *= dsp.compressorGainRight;
  const delayRead = (dsp.delayIndex - dsp.delayFrames + dsp.delayLeft.length) % dsp.delayLeft.length;
  const delayedLeft = dsp.delayLeft[delayRead];
  const delayedRight = dsp.delayRight[delayRead];
  dsp.delayLeft[dsp.delayIndex] = left + delayedLeft * Math.max(0, Math.min(0.92, spec.delayFeedback));
  dsp.delayRight[dsp.delayIndex] = right + delayedRight * Math.max(0, Math.min(0.92, spec.delayFeedback));
  dsp.delayIndex = (dsp.delayIndex + 1) % dsp.delayLeft.length;
  const reverbLeft = dsp.reverbLeft[dsp.reverbIndex % dsp.reverbLeft.length];
  const reverbRight = dsp.reverbRight[dsp.reverbIndex % dsp.reverbRight.length];
  dsp.reverbLeft[dsp.reverbIndex % dsp.reverbLeft.length] = left + reverbRight * dsp.reverbFeedback;
  dsp.reverbRight[dsp.reverbIndex % dsp.reverbRight.length] = right + reverbLeft * dsp.reverbFeedback;
  dsp.reverbIndex++;
  const localTime = Math.max(0, timelineTime - cursor.clip.start);
  const remaining = Math.max(0, cursor.clip.duration - localTime);
  const envelope =
    (spec.fadeIn > 0 ? Math.min(1, localTime / spec.fadeIn) : 1) *
    (spec.fadeOut > 0 ? Math.min(1, remaining / spec.fadeOut) : 1);
  cursor.processedLeft = (left * dsp.dry + delayedLeft * dsp.delayMix + reverbLeft * dsp.reverbMix) * envelope;
  cursor.processedRight = (right * dsp.dry + delayedRight * dsp.delayMix + reverbRight * dsp.reverbMix) * envelope;
}

function compressorTargetGain(sample: number, threshold: number, ratio: number) {
  const amplitude = Math.abs(sample);
  if (ratio <= 1 || amplitude <= threshold || amplitude === 0) return 1;
  return (threshold + (amplitude - threshold) / ratio) / amplitude;
}

function smoothCompressorGain(current: number, target: number, dsp: ExportAudioDspState) {
  const coefficient = target < current ? dsp.compressorAttackCoefficient : dsp.compressorReleaseCoefficient;
  return target + coefficient * (current - target);
}

async function advanceExportAudioCursor(cursor: ExportAudioCursor, sourceTime: number) {
  while (!cursor.done && (!cursor.sample || sourceTime >= cursor.sample.timestamp + cursor.sample.duration)) {
    cursor.sample?.close();
    const next = await cursor.iterator.next();
    cursor.sample = next.done ? null : next.value;
    cursor.done = Boolean(next.done);
    cursor.planes = [];
    if (cursor.sample) {
      for (let channel = 0; channel < cursor.sample.numberOfChannels; channel++) {
        const plane = new Float32Array(
          cursor.sample.allocationSize({ planeIndex: channel, format: "f32-planar" }) / Float32Array.BYTES_PER_ELEMENT,
        );
        cursor.sample.copyTo(plane, { planeIndex: channel, format: "f32-planar" });
        cursor.planes.push(plane);
      }
    }
  }
}

async function createExportAudioCursors(message: Extract<EngineRequest, { type: "export" }>, duration: number) {
  const cursors: ExportAudioCursor[] = [];
  const exportStart = message.settings.startTime;
  const exportEnd = exportStart + duration;
  for (const clip of message.clips) {
    if (!clip.assetId) continue;
    const runtime = mediaRuntimes.get(clip.assetId);
    const sink = runtime?.audioSink;
    const registration = exportMediaFiles.get(clip.assetId);
    if (
      !sink &&
      (!registration ||
        registration.hasAudio === false ||
        registration.kind === "image" ||
        registration.kind === "model")
    )
      continue;
    const timelineStart = Math.max(exportStart, clip.start);
    const timelineEnd = Math.min(exportEnd, clip.start + clip.duration);
    if (timelineEnd <= timelineStart || clip.volume <= -60) continue;
    const maximumKeyedSpeed = Math.max(
      clip.speed,
      ...clip.keyframes.filter((keyframe) => keyframe.property === "speed").map((keyframe) => keyframe.value),
    );
    const speed = Math.max(0.25, Math.min(10, maximumKeyedSpeed / 100));
    const sourceStart = Math.max(0, clip.offset);
    const sourceEnd = Math.min(
      runtime?.duration ?? Infinity,
      Math.max(sourceStart, clip.offset + (timelineEnd - clip.start) * speed),
    );
    cursors.push({
      clip,
      iterator: registration
        ? exportAudioSamples(clip.assetId, sourceStart, sourceEnd)
        : sink!.samples(sourceStart, sourceEnd),
      sample: null,
      planes: [],
      outputStart: timelineStart - exportStart,
      outputEnd: timelineEnd - exportStart,
      done: false,
      processedLeft: 0,
      processedRight: 0,
    });
  }
  return cursors;
}

function exportHasAudio(message: Extract<EngineRequest, { type: "export" }>, duration: number) {
  const exportStart = message.settings.startTime;
  const exportEnd = exportStart + duration;
  return message.clips.some(
    (clip) =>
      clip.assetId &&
      clip.volume > -60 &&
      clip.start < exportEnd &&
      clip.start + clip.duration > exportStart &&
      Boolean(
        mediaRuntimes.get(clip.assetId)?.audioSink ||
        (exportMediaFiles.get(clip.assetId)?.hasAudio ?? exportMediaFiles.get(clip.assetId)?.kind === "audio"),
      ),
  );
}

async function encodeExportAudio(
  source: AudioSampleSource,
  message: Extract<EngineRequest, { type: "export" }>,
  duration: number,
) {
  const sampleRate = 48_000;
  const blockSize = 1024;
  const channelCount = message.audioChannels === "mono" ? 1 : 2;
  const cursors = await createExportAudioCursors(message, duration);
  try {
    for (let blockStartFrame = 0; blockStartFrame < Math.ceil(duration * sampleRate); blockStartFrame += blockSize) {
      if (canceledExports.has(message.requestId)) throw new DOMException("Export canceled", "AbortError");
      for (const cursor of cursors) {
        if (cursor.iterator && blockStartFrame / sampleRate >= cursor.outputEnd && !cursor.released) {
          cursor.sample?.close();
          cursor.sample = null;
          cursor.planes = [];
          cursor.dsp = undefined;
          await cursor.iterator.return();
          cursor.done = true;
          cursor.released = true;
        }
      }
      while (blockStartFrame / sampleRate > exportVideoTime + 0.5) {
        if (canceledExports.has(message.requestId)) throw new DOMException("Export canceled", "AbortError");
        await new Promise<void>((resolve) => worker.setTimeout(resolve, 0));
      }
      const frames = Math.min(blockSize, Math.ceil(duration * sampleRate) - blockStartFrame);
      const mixed = new Float32Array(frames * channelCount);
      for (let frame = 0; frame < frames; frame++) {
        const outputTime = (blockStartFrame + frame) / sampleRate;
        for (const cursor of cursors) {
          if (outputTime < cursor.outputStart || outputTime >= cursor.outputEnd) continue;
          const timelineTime = message.settings.startTime + outputTime;
          const animatedClip = evaluateClipAtTime(cursor.clip, timelineTime);
          const speed = Math.max(0.25, Math.min(4, animatedClip.speed / 100));
          const sourceTime = cursor.clip.offset + (timelineTime - cursor.clip.start) * speed;
          await advanceExportAudioCursor(cursor, sourceTime);
          const sample = cursor.sample;
          if (
            !sample ||
            sourceTime < sample.timestamp ||
            sourceTime >= sample.timestamp + sample.duration ||
            !cursor.planes.length
          )
            continue;
          const sampleFrame = Math.min(
            sample.numberOfFrames - 1,
            Math.max(0, Math.floor((sourceTime - sample.timestamp) * sample.sampleRate)),
          );
          const monoOrLeft = cursor.planes[0]?.[sampleFrame] ?? 0;
          const right = cursor.planes[Math.min(1, cursor.planes.length - 1)]?.[sampleFrame] ?? monoOrLeft;
          processExportAudio(cursor, monoOrLeft, right, timelineTime, sampleRate);
          const processedLeft = cursor.processedLeft;
          const processedRight = cursor.processedRight;
          const localTime = Math.max(0, timelineTime - animatedClip.start);
          const transition = clipTransitionGain(animatedClip, localTime);
          const volume = animatedClip.volume <= -60 ? 0 : Math.min(4, 10 ** (animatedClip.volume / 20)) * transition;
          if (channelCount === 1) {
            mixed[frame] += (processedLeft + processedRight) * 0.5 * volume;
          } else {
            const pan = Math.max(-1, Math.min(1, animatedClip.pan / 100));
            const leftGain = Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * volume;
            const rightGain = Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * volume;
            mixed[frame * 2] += processedLeft * leftGain;
            mixed[frame * 2 + 1] += processedRight * rightGain;
          }
        }
        for (let channel = 0; channel < channelCount; channel++) {
          const index = frame * channelCount + channel;
          mixed[index] = Math.max(-1, Math.min(1, mixed[index]));
        }
      }
      const sample = new AudioSample({
        data: mixed,
        format: "f32",
        numberOfChannels: channelCount,
        sampleRate,
        timestamp: blockStartFrame / sampleRate,
      });
      try {
        await source.add(sample);
      } finally {
        sample.close();
      }
    }
  } finally {
    for (const cursor of cursors) {
      cursor.sample?.close();
      await cursor.iterator.return();
    }
    source.close();
  }
}

async function exportVideo(message: Extract<EngineRequest, { type: "export" }>) {
  if (!graphics) throw new Error("レンダーエンジンの準備が完了していません");
  const exportWidth = Math.max(2, Math.min(7680, Math.floor(message.settings.width / 2) * 2));
  const exportHeight = Math.max(2, Math.min(4320, Math.floor(message.settings.height / 2) * 2));
  const fps = Math.max(1, Math.min(120, message.settings.fps));
  const duration = Math.max(1 / fps, message.duration);
  const totalFrames = Math.ceil(duration * fps);
  // Old project documents may not have audio metadata. Probe tracks sequentially,
  // without retaining decoders or hydrating every future visual asset.
  for (const clip of message.clips) {
    if (
      !clip.assetId ||
      clip.volume <= -60 ||
      clip.start >= message.settings.startTime + duration ||
      clip.start + clip.duration <= message.settings.startTime
    )
      continue;
    const registration = exportMediaFiles.get(clip.assetId);
    if (
      !registration ||
      registration.hasAudio !== undefined ||
      registration.kind === "image" ||
      registration.kind === "model"
    )
      continue;
    const { input, initInput } = createMediaInput({
      mediaSource: new BlobSource(registration.file, { maxCacheSize: MEDIA_READ_CACHE_BYTES }),
      initMediaSource: registration.initFile
        ? new BlobSource(registration.initFile, { maxCacheSize: MEDIA_READ_CACHE_BYTES })
        : undefined,
    });
    try {
      registration.hasAudio = Boolean(await input.getPrimaryAudioTrack());
    } finally {
      input.dispose();
      initInput?.dispose();
    }
  }
  fullResolutionImages = true;
  setEffectResolutionLimit(Infinity);
  exportAssetSignature = "";
  await prepareExportAssets(message.clips, message.sceneSettings, message.settings.startTime);
  const exportCanvas = new OffscreenCanvas(exportWidth, exportHeight);
  const initialSettings = evaluateSceneSettingsAtTime(message.sceneSettings, message.settings.startTime);
  graphics.applySettings(initialSettings);
  const exportRenderer = new THREE.WebGPURenderer({
    canvas: exportCanvas,
    antialias: initialSettings.renderer.antialias,
    samples: initialSettings.renderer.samples,
    alpha: initialSettings.renderer.transparentBackground,
    outputBufferType:
      initialSettings.renderer.outputBuffer === "float16" ? THREE.HalfFloatType : THREE.UnsignedByteType,
  });
  exportRenderer.setPixelRatio(1);
  exportRenderer.setSize(exportWidth, exportHeight, false);
  exportRenderer.outputColorSpace = THREE.SRGBColorSpace;
  await exportRenderer.init();
  enableExternalVideoTextures(exportRenderer);
  let exportCamera = graphics.createCameraForSize(exportWidth, exportHeight);
  applyExportFrameSettings(exportRenderer, exportCamera, initialSettings, exportWidth, exportHeight);
  await exportRenderer.compileAsync(graphics.scene, exportCamera);
  let exportPipeline = initialSettings.renderer.postProcessing
    ? createRenderPipeline(exportRenderer, graphics.scene, exportCamera, initialSettings)
    : null;
  let pipelineSignature = renderPipelineSettingsSignature(initialSettings);

  const target = createExportTarget(message.requestId, "media");
  const initTarget = message.settings.format === "cmaf" ? createExportTarget(message.requestId, "init") : undefined;
  const format =
    message.settings.format === "mp4"
      ? new Mp4OutputFormat({ fastStart: false })
      : message.settings.format === "mov"
        ? new MovOutputFormat({ fastStart: false })
        : message.settings.format === "cmaf"
          ? new CmafOutputFormat()
          : new WebMOutputFormat();
  const output = new Output({ format, target, ...(initTarget ? { initTarget } : {}) });
  const source = new CanvasSource(exportCanvas, {
    codec: message.settings.videoCodec,
    quality: new Quality({ bitrate: Math.max(250_000, Math.min(100_000_000, message.settings.bitrate)) }),
    keyFrameInterval: 2,
    hardwareAcceleration: "no-preference",
    latencyMode: "quality",
  });
  output.addVideoTrack(source, { frameRate: fps, maximumPacketCount: totalFrames });
  const audioSource =
    message.settings.audioCodec === "none" || !exportHasAudio(message, duration)
      ? null
      : new AudioSampleSource({
          codec: message.settings.audioCodec,
          quality: new Quality({ bitrate: Math.max(32_000, Math.min(512_000, message.settings.audioBitrate)) }),
          transform: { numberOfChannels: message.audioChannels === "mono" ? 1 : 2, sampleRate: 48_000 },
        });
  if (audioSource) output.addAudioTrack(audioSource);

  let audioPromise: Promise<void> | null = null;
  try {
    // Export must start its own sequential decode session, independent of the
    // preview playhead. Re-seeking from a key frame for every output frame also
    // repeatedly creates and tears down decoders for the same GOP.
    closeVideoSampleCursors();
    await output.start();
    exportVideoTime = 0;
    audioPromise = audioSource ? encodeExportAudio(audioSource, message, duration) : null;
    // Observe failures immediately while video is being encoded. The original
    // promise is still awaited below so an audio failure fails the export.
    void audioPromise?.catch(() => undefined);
    const frameDuration = 1 / fps;
    for (let frame = 0; frame < totalFrames; frame++) {
      if (canceledExports.has(message.requestId)) throw new DOMException("Export canceled", "AbortError");
      const time = frame / fps;
      exportVideoTime = time;
      const timelineTime = message.settings.startTime + time;
      const frameSettings = evaluateSceneSettingsAtTime(message.sceneSettings, timelineTime);
      graphics.applySettings(frameSettings);
      const projectionChanged =
        exportCamera.userData.projection !== frameSettings.camera.projection &&
        exportCamera instanceof THREE.PerspectiveCamera !== (frameSettings.camera.projection === "perspective");
      if (projectionChanged) exportCamera = graphics.createCameraForSize(exportWidth, exportHeight);
      applyExportFrameSettings(exportRenderer, exportCamera, frameSettings, exportWidth, exportHeight);
      const nextPipelineSignature = renderPipelineSettingsSignature(frameSettings);
      if (nextPipelineSignature !== pipelineSignature) {
        exportPipeline?.dispose();
        exportPipeline = frameSettings.renderer.postProcessing
          ? createRenderPipeline(exportRenderer, graphics.scene, exportCamera, frameSettings)
          : null;
        pipelineSignature = nextPipelineSignature;
      }
      exportPipeline?.updateSettings(frameSettings);
      const frameClips = evaluateClipsAtTime(message.clips, timelineTime);
      await prepareExportAssets(frameClips, frameSettings, timelineTime);
      const frameIndex = createRenderFrameIndex(frameClips, timelineTime);
      await updateTimelineSceneObjects(frameIndex);
      updateImageSurfaces(frameIndex);
      updateModelSurfaces(timelineTime, frameIndex);
      updateParticleSurfaces(timelineTime, frameIndex, exportRenderer);
      const { retiredFrames, readyClipIds, samplesToClose } = await updateVideoSurfaces(
        timelineTime,
        frameIndex,
        "export",
      );
      try {
        applyTimelineHierarchy(frameIndex.activeClips);
        await pluginRuntime.runFrame(
          { time: timelineTime, fps, mode: "export" },
          { renderer: exportRenderer, scene: graphics.scene, camera: exportCamera },
        );
        graphics.renderCamera(exportRenderer, exportCamera, () => {
          if (exportPipeline) exportPipeline.render();
          else exportRenderer.render(graphics!.scene, exportCamera);
        });
        // Keep decoded resources alive until the canvas has been captured and
        // accepted by the encoder, including while it applies backpressure.
        await source.add(time, frameDuration, { keyFrame: frame % Math.max(1, Math.round(fps * 2)) === 0 });
      } finally {
        retiredFrames.forEach((retired) => retired.close());
        samplesToClose.forEach((sample) => sample?.close());
      }
      for (const ready of readyClipIds) {
        reportedVideoClips.add(ready.clipId);
        send({ type: "video-frame-ready", ...ready });
      }
      if (frame % Math.max(1, Math.round(fps / 4)) === 0 || frame === totalFrames - 1) {
        send({ type: "export-progress", requestId: message.requestId, progress: (frame + 1) / totalFrames });
      }
    }
    source.close();
    exportVideoTime = duration;
    if (audioPromise) await audioPromise;
    await output.finalize();

    const mimeType =
      message.settings.format === "mov"
        ? "video/quicktime"
        : message.settings.format === "webm"
          ? "video/webm"
          : "video/mp4";
    send({ type: "export-complete", requestId: message.requestId, buffer: new ArrayBuffer(0), mimeType });
  } catch (error) {
    // Cancel first to release any backpressure blocking the other track.
    canceledExports.add(message.requestId);
    if (output.state === "started") await output.cancel();
    await audioPromise?.catch(() => undefined);
    if ((error as DOMException).name === "AbortError") {
      send({ type: "export-canceled", requestId: message.requestId });
      return;
    }
    throw error;
  } finally {
    canceledExports.delete(message.requestId);
    exportWriteBridge?.abort();
    exportWriteBridge = undefined;
    fullResolutionImages = false;
    setEffectResolutionLimit(2048);
    closeVideoSampleCursors();
    exportPipeline?.dispose();
    await exportRenderer.dispose();
    graphics.applySettings(sceneSettings);
    await render(lastTimelineTime, false, "realtime", previewFps);
  }
}

async function exportStill(message: Extract<EngineRequest, { type: "export-still" }>) {
  exclusiveMediaOperation = true;
  try {
    await assetPreparationLane.idle();
    await Promise.allSettled([...backgroundOperations]);
    flushAssetPublications();
    return await exportStillFrame(message);
  } finally {
    exclusiveMediaOperation = false;
    fullResolutionImages = false;
    setEffectResolutionLimit(2048);
  }
}

async function exportStillFrame(message: Extract<EngineRequest, { type: "export-still" }>) {
  if (!graphics) throw new Error("レンダーエンジンの準備が完了していません");
  const exportWidth = Math.max(1, Math.min(7680, Math.floor(message.width)));
  const exportHeight = Math.max(1, Math.min(4320, Math.floor(message.height)));
  const exportCanvas = new OffscreenCanvas(exportWidth, exportHeight);
  const stillSettings = evaluateSceneSettingsAtTime(message.sceneSettings, message.time);
  graphics.applySettings(stillSettings);
  const renderer = new THREE.WebGPURenderer({
    canvas: exportCanvas,
    antialias: stillSettings.renderer.antialias,
    samples: stillSettings.renderer.samples,
    alpha: true,
    outputBufferType: stillSettings.renderer.outputBuffer === "float16" ? THREE.HalfFloatType : THREE.UnsignedByteType,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(exportWidth, exportHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const camera = graphics.createCameraForSize(exportWidth, exportHeight);
  applyExportFrameSettings(renderer, camera, stillSettings, exportWidth, exportHeight);
  let pipeline: ReturnType<typeof createRenderPipeline> | null = null;
  try {
    await renderer.init();
    enableExternalVideoTextures(renderer);
    fullResolutionImages = true;
    setEffectResolutionLimit(Infinity);
    const ids = collectExportAssetIds(
      message.clips.filter((clip) => message.time >= clip.start && message.time < clip.start + clip.duration),
      stillSettings,
      standaloneObjects.values(),
    );
    for (const id of ids) if (imageRuntimes.has(id)) await hydrateImage(id);
    const clips = evaluateClipsAtTime(message.clips, message.time);
    const frameIndex = createRenderFrameIndex(clips, message.time);
    await updateTimelineSceneObjects(frameIndex);
    updateImageSurfaces(frameIndex);
    updateModelSurfaces(message.time, frameIndex);
    updateParticleSurfaces(message.time, frameIndex, renderer);
    const { retiredFrames, samplesToClose } = await updateVideoSurfaces(message.time, frameIndex);
    applyTimelineHierarchy(frameIndex.activeClips);
    await pluginRuntime.runFrame(
      { time: message.time, fps: previewFps, mode: "still" },
      { renderer, scene: graphics.scene, camera },
    );
    await renderer.compileAsync(graphics.scene, camera);
    pipeline = stillSettings.renderer.postProcessing
      ? createRenderPipeline(renderer, graphics.scene, camera, stillSettings)
      : null;
    graphics.renderCamera(renderer, camera, () => {
      if (pipeline) pipeline.render();
      else renderer.render(graphics!.scene, camera);
    });
    await submittedGpuWork(renderer);
    retiredFrames.forEach((frame) => frame.close());
    samplesToClose.forEach((sample) => sample?.close());
    const blob = await exportCanvas.convertToBlob({ type: "image/png" });
    const buffer = await blob.arrayBuffer();
    send({ type: "export-complete", requestId: message.requestId, buffer, mimeType: "image/png" }, [buffer]);
  } finally {
    pipeline?.dispose();
    await renderer.dispose();
    fullResolutionImages = false;
    setEffectResolutionLimit(2048);
    for (const [id, runtime] of [...imageRuntimes]) if (runtime.fullResolution) await hydrateImage(id);
    graphics.applySettings(sceneSettings);
    await render(lastTimelineTime, false, "realtime", previewFps);
  }
}

function applyTimelineSnapshot(snapshot: TimelineSnapshot) {
  if (snapshot.revision <= timelineRevision) return;
  timelineRevision = snapshot.revision;
  const invalidatedRanges: Array<{ start: number; end: number }> = [];
  const next = new Map(snapshot.clips.map((clip) => [clip.id, clip]));
  for (const [id, previous] of renderTimeline) {
    const replacement = next.get(id);
    if (!replacement || JSON.stringify(previous) !== JSON.stringify(replacement)) {
      invalidatedRanges.push({ start: previous.start, end: previous.start + previous.duration });
    }
  }
  for (const clip of snapshot.clips) {
    const previous = renderTimeline.get(clip.id);
    if (!previous || JSON.stringify(previous) !== JSON.stringify(clip)) {
      invalidatedRanges.push({ start: clip.start, end: clip.start + clip.duration });
    }
  }
  renderTimeline.clear();
  for (const clip of snapshot.clips) renderTimeline.set(clip.id, clip);
  renderTimelineArrayDirty = true;
  invalidateTimelineRanges(invalidatedRanges);
}

function applyTimelinePatch(patch: TimelinePatch) {
  if (patch.revision <= timelineRevision) return;
  timelineRevision = patch.revision;
  const invalidatedRanges: Array<{ start: number; end: number }> = [];
  for (const id of patch.removes) {
    const previous = renderTimeline.get(id);
    if (previous) invalidatedRanges.push({ start: previous.start, end: previous.start + previous.duration });
    renderTimeline.delete(id);
  }
  for (const clip of patch.upserts) {
    const previous = renderTimeline.get(clip.id);
    if (previous) invalidatedRanges.push({ start: previous.start, end: previous.start + previous.duration });
    invalidatedRanges.push({ start: clip.start, end: clip.start + clip.duration });
    renderTimeline.set(clip.id, clip);
  }
  renderTimelineArrayDirty = true;
  invalidateTimelineRanges(invalidatedRanges);
}

function invalidateTimelineRanges(ranges: Array<{ start: number; end: number }>) {
  if (!ranges.length) return;
  invalidatePreviewCache();
  cacheStatus();
}

function applySceneSettingsPatch(patch: NonNullable<Extract<EngineRequest, { type: "render" }>["sceneSettingsPatch"]>) {
  sceneSettings = {
    ...sceneSettings,
    background: { ...sceneSettings.background, ...patch.background },
    camera: { ...sceneSettings.camera, ...patch.camera },
    cameras: patch.cameras ?? sceneSettings.cameras,
    cameraCuts: patch.cameraCuts === null ? undefined : (patch.cameraCuts ?? sceneSettings.cameraCuts),
    renderer: { ...sceneSettings.renderer, ...patch.renderer },
    lights: patch.lights ?? sceneSettings.lights,
    keyframes: patch.keyframes === null ? undefined : (patch.keyframes ?? sceneSettings.keyframes),
  };
  graphics?.applySettings(sceneSettings);
  invalidatePreviewCache();
  cacheStatus();
}

async function resetProjectResources(generation: number) {
  assetPreparationLane.cancelAll(() => {});
  await assetPreparationLane.idle();
  await Promise.allSettled([...backgroundOperations]);
  pendingAssetPublications.clear();
  await pluginRuntime.clear();
  closeVideoSampleCursors();
  try {
    mediaBuffer.clear();
  } catch (error) {
    console.error("Media disposal failed", error);
  }
  bufferedAssets.clear();
  for (const id of [...particleSurfaces.keys()]) removeParticleSurface(id);
  sceneCore?.dispose();
  standaloneObjects.clear();
  renderTimeline.clear();
  renderTimelineArray = [];
  renderTimelineArrayDirty = true;
  timelineRevision = 0;
  sceneClipSignatures.clear();
  sceneClipStructuralSignatures.clear();
  timelineRoots.clear();
  reportedVideoClips.clear();
  activePickRoots.length = 0;
  previewPickRoots.length = 0;
  activeHierarchyIds.clear();
  mediaRuntimes.clear();
  thumbnailMediaRuntimes.clear();
  waveformMediaRuntimes.clear();
  imageRuntimes.clear();
  modelRuntimes.clear();
  for (const ids of [
    reusableRenderFrameIndex.videoIds,
    reusableRenderFrameIndex.imageIds,
    reusableRenderFrameIndex.modelIds,
    reusableRenderFrameIndex.particleIds,
    reusableRenderFrameIndex.sceneObjectIds,
  ])
    ids.clear();
  if (graphics) {
    graphics.scene.background = null;
    graphics.scene.environment = null;
    graphics.invalidateTextures();
  }
  timelineThumbnailCache.clear();
  timelineThumbnailCacheBytes = 0;
  timelineThumbnailAssetRevisions.clear();
  audioWaveformCache.clear();
  canceledThumbnailRequests.clear();
  releaseLocalFonts();
  invalidatePreviewCache();
  resetPreviewDecoder();
  await frameRetirement.drain();
  if (graphics) await submittedGpuWork(graphics.renderer);
  encoder?.close();
  encoder = null;
  if (cachedPreviewSurface) {
    cachedPreviewSurface.frame?.close();
    cachedPreviewSurface.texture.dispose();
    cachedPreviewSurface.mesh.geometry.dispose();
    cachedPreviewSurface.mesh.material.dispose();
    cachedPreviewSurface.mesh.removeFromParent();
    cachedPreviewSurface = null;
  }
  closeVideoFrames(deferredPreviewFrames);
  deferredPreviewFrames = [];
  textCaretState = undefined;
  textCaret.sync();
  transformHandleClipId = undefined;
  previewFocusClipId = undefined;
  memoryPreviewScale = 1;
  graphics?.setMemoryPressure(1);
  previewPerformance.clear();
  latestGpuMs = undefined;
  frameTimingLastSubmitMs = 0;
  playbackActive = false;
  lastTimelineTime = 0;
  lastMediaBufferStatus = "";
  lastCacheStatus = "";
  reusableRenderFrameIndex.clips = [];
  reusableRenderFrameIndex.residentClips.length = 0;
  reusableRenderFrameIndex.activeClips.length = 0;
  projectGeneration = generation;
  if (ramPreviewEnabled) setupEncoder();
  cacheStatus(true);
  sendMediaBufferState();
  if (graphics)
    send({
      type: "ready",
      backend: graphics.backend,
      mediaBunnyReady: true,
      cameraProjection: sceneSettings.camera.projection,
    });
}

async function handleMessage(message: EngineRequest) {
  if (
    message.type !== "init" &&
    message.type !== "project-reset" &&
    message.generation !== undefined &&
    message.generation !== requestedGeneration
  )
    return;
  let renderCompletion: Omit<Extract<EngineResponse, { type: "render-complete" }>, "type" | "sequence"> | undefined;
  try {
    if (message.type === "export-cancel") canceledExports.add(message.requestId);
    if (message.type === "init") await initialize(message);
    if (message.type === "export-media-register") exportMediaFiles.set(message.assetId, message);
    if (message.type === "project-reset") await resetProjectResources(message.generation ?? requestedGeneration);
    if (message.type === "font-release") releaseLocalFonts(message.fontIds);
    if (message.type === "attach-canvas") {
      await replaceCanvas(message.canvas, message.width, message.height, message.dpr);
      if (!graphics) throw new Error("Three.js scene is not initialized");
      send({
        type: "ready",
        backend: graphics.backend,
        mediaBunnyReady: true,
        cameraProjection: sceneSettings.camera.projection,
      });
      cacheStatus(true);
      await render(lastTimelineTime, true, playbackActive ? "playback" : "realtime", previewFps);
    }
    if (message.type === "resize" && graphics) {
      width = Math.max(1, message.width);
      height = Math.max(1, message.height);
      dpr = message.dpr;
      graphics.resize(width, height, dpr);
      encoder?.close();
      setupEncoder();
      invalidatePreviewCache();
      cacheStatus(true);
      await render(lastTimelineTime, false, playbackActive ? "playback" : "realtime", previewFps);
    }
    if (message.type === "render") {
      flushAssetPublications();
      if (message.sceneSettingsPatch) applySceneSettingsPatch(message.sceneSettingsPatch);
      previewFocusClipId = message.focusClipId;
      previewView = message.previewView;
      const startedAt = performance.now();
      const queueMs =
        message.requestedAt === undefined ? 0 : Math.max(0, performance.timeOrigin + startedAt - message.requestedAt);
      frameTiming = {
        frame: Math.floor(message.time * message.fps + 1e-6),
        queueMs,
        sceneMs: 0,
        decodeMs: 0,
        pluginMs: 0,
        submitMs: 0,
        totalMs: 0,
        cacheHit: false,
      };
      try {
        renderCompletion = await render(
          message.time,
          message.cache,
          message.mode,
          message.fps,
          previewFocusClipId,
          message.revision ?? appliedPreviewRenderRevision,
        );
        frameTiming.totalMs = queueMs + performance.now() - startedAt;
        frameTimingLastSubmitMs = frameTiming.submitMs;
        previewPerformance.record(frameTiming);
        const now = performance.now();
        if (graphics && now - lastRendererStatsAt >= 500) {
          lastRendererStatsAt = now;
          renderCompletion = {
            ...renderCompletion,
            rendererStats: {
              ...graphics.rendererInfo,
              frameMs: frameTiming.submitMs,
              preview: {
                ...previewPerformance.snapshot(),
                skippedFrames: message.skippedFrames ?? 0,
                lastFrame: frameTiming.frame,
                scale: adaptivePreviewQuality.scale,
                ...(latestGpuMs === undefined ? {} : { gpuMs: latestGpuMs }),
              },
            },
          };
          sendMediaBufferState(mediaBuffer.reconcile());
        }
        // Optional backend timestamp queries resolve asynchronously; never fence
        // CPU frame timing on a GPU readback.
        if (
          graphics &&
          now - lastGpuTimingAt >= 500 &&
          !gpuTimingPending &&
          (graphics.renderer.backend as unknown as { trackTimestamp?: boolean }).trackTimestamp
        ) {
          gpuTimingPending = true;
          lastGpuTimingAt = now;
          const renderer = graphics.renderer;
          const generation = projectGeneration;
          void renderer
            .resolveTimestampsAsync("render")
            .then((ms) => {
              if (graphics?.renderer === renderer && generation === projectGeneration) latestGpuMs = ms;
            })
            .catch(() => {
              latestGpuMs = undefined;
            })
            .finally(() => {
              gpuTimingPending = false;
            });
        }
      } finally {
        frameTiming = undefined;
      }
    }
    if (message.type === "timeline-sync") {
      applyTimelineSnapshot(message.snapshot);
      if (!playbackActive && !messageQueue.some((queued) => queued.type === "render")) await preloadTimelineObjects();
    }
    if (message.type === "timeline-patch") {
      applyTimelinePatch(message.patch);
      if (!playbackActive && !messageQueue.some((queued) => queued.type === "render")) await preloadTimelineObjects();
    }
    if (message.type === "media-buffer-ready") {
      flushAssetPublications();
      reconcileMediaBuffer();
      if (!playbackActive) scheduleStoppedPreview();
    }
    if (message.type === "media-buffer-plan") sendMediaBufferState(mediaBuffer.setGraph(message.graph));
    if (message.type === "media-buffer-load") await loadRequestedMediaBufferAsset(message);
    if (message.type === "inspect-media") await inspectMedia(message);
    if (message.type === "release-media") releaseMedia(message.assetId);
    if (message.type === "inspect-image") await inspectImage(message);
    if (message.type === "inspect-model") await inspectModel(message);
    if (message.type === "decode-audio-preview") await decodeAudioPreview(message);
    if (message.type === "media-thumbnail") await createMediaThumbnail(message);
    if (message.type === "export") await exportVideo(message);
    if (message.type === "export-still") await exportStill(message);
    if (message.type === "preview-cache-settings") {
      ramPreviewEnabled = message.enabled;
      requestedPreviewMaxBytes = Math.max(0, message.maxBytes);
      rebalanceMemory();
      if (!ramPreviewEnabled) {
        try {
          encoder?.close();
        } catch {
          /* Encoder may already be closed. */
        }
        encoder = null;
        resetPreviewDecoder();
        invalidatePreviewCache();
        if (cachedPreviewSurface) cachedPreviewSurface.mesh.visible = false;
      } else if (!encoder) setupEncoder();
      cacheStatus(true);
      await render(lastTimelineTime, false, "realtime", previewFps);
    }
    if (message.type === "geometry-upsert") {
      if (!sceneCore) throw new Error("Three.js scene is not initialized");
      standaloneObjects.set(message.object.id, message.object);
      await sceneCore.upsert(message.object);
      send({ type: "geometry-ready", id: message.object.id });
      graphics?.render();
    }
    if (message.type === "geometry-remove") {
      standaloneObjects.delete(message.id);
      sceneCore?.remove(message.id);
      graphics?.render();
    }
    if (message.type === "font-register") {
      await registerLocalFont(message.fontId, message.buffer);
      send({ type: "font-ready", fontId: message.fontId });
    }
    if (message.type === "font-variation-register") {
      await registerLocalFontVariation(message.fontId, message.sourceFontId, message.variations);
      send({ type: "font-ready", fontId: message.fontId });
    }
    if (message.type === "inspector-camera" && graphics) {
      graphics.moveInspectorCamera(message.operation, message.deltaX, message.deltaY);
      if (!playbackActive) graphics.render("inspector");
    }
    if (message.type === "transform-handles" && graphics) {
      transformHandleClipId = message.clipId;
      transformHandles?.sync(
        message.clipId && previewView === "camera" && !playbackActive ? timelineRoots.get(message.clipId) : undefined,
        graphics.previewCamera,
        height,
        `${timelineRevision}:${lastTimelineTime}`,
      );
      if (!playbackActive && !messageQueue.some((queued) => queued.type === "render")) graphics.render(previewView);
    }
    if (message.type === "camera-handles" && graphics) {
      cameraHandlesVisible = message.visible;
      cameraHandles?.sync(
        graphics.camera,
        graphics.previewCamera,
        height,
        previewView === "inspector",
        cameraHandlesVisible,
      );
      if (!playbackActive && previewView === "inspector" && !messageQueue.some((queued) => queued.type === "render"))
        graphics.render("inspector");
    }
    if (message.type === "camera-handle-drag" && graphics) {
      let transform;
      if (message.phase === "start") {
        const evaluatedCamera = evaluateSceneSettingsAtTime(sceneSettings, lastTimelineTime).camera;
        cameraHandles?.beginDrag(message.handle, message.ndcX, message.ndcY, evaluatedCamera, graphics.previewCamera);
      } else {
        transform = cameraHandles?.dragTo(message.ndcX, message.ndcY, graphics.previewCamera);
        if (message.phase === "end") cameraHandles?.endDrag();
      }
      send({ type: "camera-handle-drag-result", requestId: message.requestId, transform });
    }
    if (message.type === "text-caret") {
      textCaretState = message.clipId ? message : undefined;
      syncTextCaret();
      if (!playbackActive && !messageQueue.some((queued) => queued.type === "render")) graphics?.render(previewView);
    }
    if (message.type === "pick")
      send({ type: "pick-result", requestId: message.requestId, ...pickSceneObject(message.ndcX, message.ndcY) });
    if (message.type === "plugin-load") {
      const plugin = await pluginRuntime.load(message.plugin);
      send({ type: "plugin-state", requestId: message.requestId, plugin });
    }
    if (message.type === "plugin-unload") await pluginRuntime.unload(message.pluginId);
    if (message.type === "clear-cache") {
      resetPreviewDecoder();
      invalidatePreviewCache();
      if (cachedPreviewSurface) {
        if (cachedPreviewSurface.frame) deferPreviewFrameRelease([cachedPreviewSurface.frame]);
        cachedPreviewSurface.texture.dispose();
        cachedPreviewSurface.mesh.geometry.dispose();
        cachedPreviewSurface.mesh.material.dispose();
        cachedPreviewSurface.mesh.removeFromParent();
        cachedPreviewSurface = null;
      }
      cacheStatus(true);
    }
  } catch (error) {
    const canceledThumbnail =
      message.type === "media-thumbnail" &&
      canceledThumbnailRequests.has(message.requestId) &&
      error instanceof DOMException &&
      error.name === "AbortError";
    if (!canceledThumbnail)
      send({
        type: "error",
        requestId: "requestId" in message ? message.requestId : undefined,
        message: error instanceof Error ? error.message : String(error || "Worker処理に失敗しました"),
      });
    if (message.type === "media-buffer-load" || message.type === "media-buffer-plan") sendMediaBufferState();
  } finally {
    if (message.type === "media-thumbnail") canceledThumbnailRequests.delete(message.requestId);
    if (message.type === "render" && message.sequence !== 0)
      send({ type: "render-complete", sequence: message.sequence, ...renderCompletion });
  }
}

let stoppedPreviewScheduled = false;
function scheduleStoppedPreview() {
  if (stoppedPreviewScheduled) return;
  stoppedPreviewScheduled = true;
  worker.setTimeout(() => {
    stoppedPreviewScheduled = false;
    if (playbackActive || messageQueue.some((message) => message.type === "render")) return;
    enqueueMessage({
      type: "render",
      sequence: 0,
      time: lastTimelineTime,
      cache: false,
      mode: "realtime",
      fps: previewFps,
      previewView,
      focusClipId: previewFocusClipId,
      generation: projectGeneration,
    });
  }, 0);
}
const messageQueue: EngineRequest[] = [];
let drainingMessages = false;
let activeQueuedMessage: EngineRequest | undefined;
const timelineThumbnailLane = new AsyncMessageLane<Extract<EngineRequest, { type: "media-thumbnail" }>>((message) =>
  runBackground(message),
);
const audioWaveformLane = new AsyncMessageLane<Extract<EngineRequest, { type: "media-thumbnail" }>>((message) =>
  runBackground(message),
);

async function drainMessages() {
  drainingMessages = true;
  while (messageQueue.length) {
    activeQueuedMessage = messageQueue.shift()!;
    await handleMessage(activeQueuedMessage);
    activeQueuedMessage = undefined;
  }
  drainingMessages = false;
  if (messageQueue.length)
    worker.setTimeout(() => {
      if (!drainingMessages) void drainMessages();
    }, 0);
}

function runBackground(message: EngineRequest) {
  const operation = handleMessage(message);
  backgroundOperations.add(operation);
  void operation.finally(() => backgroundOperations.delete(operation));
  return operation;
}

function enqueueMessage(message: EngineRequest) {
  if (message.type === "project-reset") {
    requestedGeneration = message.generation ?? requestedGeneration + 1;
    previewRenderRevision = 0;
    appliedPreviewRenderRevision = 0;
    const cancel = (queued: Extract<EngineRequest, { type: "media-thumbnail" }>) =>
      canceledThumbnailRequests.add(queued.requestId);
    timelineThumbnailLane.cancelAll(cancel);
    audioWaveformLane.cancelAll(cancel);
    if (activeQueuedMessage?.type === "media-thumbnail") cancel(activeQueuedMessage);
    const initialization = messageQueue.filter((queued) => queued.type === "init" || queued.type === "attach-canvas");
    messageQueue.splice(0, messageQueue.length, ...initialization, message);
    if (!drainingMessages) void drainMessages();
    return;
  }
  if (message.type === "render-intent") {
    // This signal must bypass the serialized decode/render queue.
    if (message.generation === undefined || message.generation === requestedGeneration)
      previewRenderRevision = Math.max(previewRenderRevision, message.revision);
    return;
  }
  if (message.type === "export-write-ack") {
    exportWriteBridge?.ack(message.sequence, message.error);
    return;
  }
  if (message.type === "export-cancel") {
    canceledExports.add(message.requestId);
    exportWriteBridge?.abort();
    return;
  }
  if (message.type === "cancel-request") {
    const index = messageQueue.findIndex((queued) => "requestId" in queued && queued.requestId === message.requestId);
    if (index >= 0) messageQueue.splice(index, 1);
    const removedTimeline = timelineThumbnailLane.remove((queued) => queued.requestId === message.requestId);
    const removedAudio = audioWaveformLane.remove((queued) => queued.requestId === message.requestId);
    const active =
      timelineThumbnailLane.hasActive((queued) => queued.requestId === message.requestId) ||
      audioWaveformLane.hasActive((queued) => queued.requestId === message.requestId) ||
      (activeQueuedMessage &&
        "requestId" in activeQueuedMessage &&
        activeQueuedMessage.requestId === message.requestId);
    if (active) canceledThumbnailRequests.add(message.requestId);
    else if (removedTimeline || removedAudio || index >= 0) canceledThumbnailRequests.delete(message.requestId);
    return;
  }
  if (message.generation !== undefined && message.generation !== projectGeneration && message.type !== "init") {
    messageQueue.push(message);
    if (!drainingMessages) void drainMessages();
    return;
  }
  if (exclusiveMediaOperation && (message.type === "media-thumbnail" || message.type === "decode-audio-preview")) {
    messageQueue.push(message);
    return;
  }
  if (message.type === "media-thumbnail" && message.timeline) {
    timelineThumbnailLane.enqueue(message);
    return;
  }
  if (
    message.type === "media-thumbnail" &&
    mediaRuntimes.get(message.assetId)?.audioSink &&
    !mediaRuntimes.get(message.assetId)?.videoSink
  ) {
    audioWaveformLane.enqueue(message);
    return;
  }
  if (message.type === "decode-audio-preview") {
    // Audio and video have independent MediaBunny sinks. Let audio buffering run
    // concurrently so a 750 ms audio window never blocks the visual frame queue.
    void runBackground(message);
    return;
  }
  if (message.type === "render") {
    for (let index = messageQueue.length - 1; index >= 0; index--) {
      if (
        messageQueue[index].type === "render" &&
        (messageQueue[index] as Extract<EngineRequest, { type: "render" }>).sequence === 0
      )
        messageQueue.splice(index, 1);
    }
    if (message.mode === "playback") {
      const index = messageQueue.findIndex(
        (queued) => queued.type !== "timeline-sync" && queued.type !== "timeline-patch",
      );
      messageQueue.splice(index < 0 ? messageQueue.length : index, 0, message);
    } else {
      const firstBackgroundTask = messageQueue.findIndex(
        (queued) =>
          queued.type === "media-thumbnail" ||
          queued.type === "inspect-media" ||
          queued.type === "inspect-image" ||
          queued.type === "inspect-model",
      );
      messageQueue.splice(firstBackgroundTask < 0 ? messageQueue.length : firstBackgroundTask, 0, message);
    }
  } else if (message.type === "media-buffer-plan") {
    for (let index = messageQueue.length - 1; index >= 0; index--) {
      if (messageQueue[index].type === "media-buffer-plan") messageQueue.splice(index, 1);
    }
    const firstBackgroundTask = messageQueue.findIndex(
      (queued) =>
        queued.type === "media-thumbnail" ||
        queued.type === "inspect-media" ||
        queued.type === "inspect-image" ||
        queued.type === "inspect-model",
    );
    messageQueue.splice(firstBackgroundTask < 0 ? messageQueue.length : firstBackgroundTask, 0, message);
  } else if (message.type === "media-buffer-load") {
    const firstBackgroundTask = messageQueue.findIndex((queued) => queued.type === "media-thumbnail");
    messageQueue.splice(firstBackgroundTask < 0 ? messageQueue.length : firstBackgroundTask, 0, message);
  } else if (message.type === "resize" || message.type === "preview-cache-settings") {
    // Drag-resizing and number inputs can outpace GPU reconfiguration. Only the
    // newest pending value is observable, so stale queued values have no value.
    for (let index = messageQueue.length - 1; index >= 0; index--) {
      if (messageQueue[index].type === message.type) messageQueue.splice(index, 1);
    }
    messageQueue.push(message);
  } else if (
    message.type === "text-caret" ||
    message.type === "pick" ||
    message.type === "transform-handles" ||
    message.type === "camera-handles" ||
    message.type === "camera-handle-drag" ||
    message.type === "inspector-camera"
  ) {
    const firstBackgroundTask = messageQueue.findIndex(
      (queued) =>
        queued.type === "media-thumbnail" ||
        queued.type === "inspect-media" ||
        queued.type === "inspect-image" ||
        queued.type === "inspect-model",
    );
    messageQueue.splice(firstBackgroundTask < 0 ? messageQueue.length : firstBackgroundTask, 0, message);
  } else {
    messageQueue.push(message);
  }
  if (!drainingMessages) void drainMessages();
}

worker.onmessage = (event: MessageEvent<EngineRequest>) => {
  if (event.data.type !== "init") return;
  channelPort = event.data.port;
  channelPort.onmessage = (channelEvent: MessageEvent<EngineRequest>) => enqueueMessage(channelEvent.data);
  channelPort.start();
  enqueueMessage(event.data);
};
