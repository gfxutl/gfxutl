import { bindWorkerImageBitmap } from "./worker-platform";
import { workerDefaults } from "./worker-defaults";
import {
  PreviewAccessUnit,
  MediaRuntime,
  VideoSurface,
  ImageRuntime,
  ModelRuntime,
  ModelSurface,
  ParticleSurface,
  ImageSurface,
  CachedPreviewSurface,
  RenderFrameIndex,
} from "./worker-types";
import { ExportAudioCursor } from "./export-audio-dsp";

import * as THREE from "three/webgpu";

import { AudioSample, AudioSampleSource, BlobSource, StreamTarget, Input, type VideoSample } from "mediabunny";
import type {
  CameraHandleKind,
  ClipEffect,
  EngineRequest,
  EngineResponse,
  MediaFileSource,
  PreviewPickResult,
  PreviewView,
  RenderClip,
  SceneObjectSpec,
  SceneSettings,
  SvgAssetSpec,
  TimelinePatch,
  TimelineSnapshot,
} from "../protocol/engine-protocol";
import { ExportWriteBridge } from "./export-write-bridge";

import { DecodedPreviewQueue } from "./decoded-preview-queue";
import { GpuFrameRetirement } from "./gpu-frame-retirement";
import { AdaptivePreviewQuality, PreviewPerformance, type PreviewFrameTiming } from "./preview-performance";
import { RamPreviewCache } from "./ram-preview-cache";
import { ThreeRendererCore } from "./three-renderer-core";
import { ThreeSceneCore } from "./three-scene-core";

import { MediaBuffer } from "./media-buffer";
import { RendererPluginRuntime } from "./renderer-plugin-runtime";
import { ThreeCameraHandles } from "./three-camera-handles";
import { ThreeTransformHandles } from "./three-transform-handles";

import { createFilterRegionNodeCache } from "./filter-region-nodes";

import { AsyncMessageLane } from "./async-message-lane";

import { PresentedPreviewFrame } from "./presented-preview-frame";

import { ThreeTextCaret } from "./three-text-caret";

import { EffectColorBindings } from "./effect-color-bindings";
import * as operations from "./worker-operations";
import type { WorkerContext } from "./worker-context";
export function createWorkerSession(worker: DedicatedWorkerGlobalScope) {
  const canceledExports = new Set<string>();
  const exportMediaFiles = new Map<string, Extract<EngineRequest, { type: "export-media-register" }>>();
  let exportWriteBridge: ExportWriteBridge | undefined;
  let exportAssetSignature = "";
  let fullResolutionImages = false;
  let exclusiveMediaOperation = false;
  let exportVideoTime = 0;
  function createExportTarget(requestId: string, target: "media" | "init"): StreamTarget {
    return operations.createExportTarget(context, requestId, target);
  }
  async function prepareExportAssets(clips: RenderClip[], settings: SceneSettings, time: number): Promise<void> {
    return operations.prepareExportAssets(context, clips, settings, time);
  }
  function exportAudioSamples(assetId: string, start: number, end: number): AsyncGenerator<AudioSample, void, unknown> {
    return operations.exportAudioSamples(context, assetId, start, end);
  }
  function denyExternalConnections(): void {
    return operations.denyExternalConnections(context);
  }
  let channelPort: MessagePort | null = null;
  let projectGeneration = 0;
  let requestedGeneration = 0;
  const backgroundOperations = new Set<Promise<void>>();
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
  function createMediaInput(source: {
    mediaSource: import("mediabunny").BlobSource;
    initMediaSource?: import("mediabunny").BlobSource;
  }): {
    input: Input<BlobSource>;
    initInput: Input<BlobSource> | undefined;
  } {
    return operations.createMediaInput(context, source);
  }
  function disposeMediaRuntime(runtime: MediaRuntime): void {
    return operations.disposeMediaRuntime(context, runtime);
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
  const timelineRoots = new Map<string, THREE.Object3D>();
  const textCaret = new ThreeTextCaret();
  let textCaretState: { clipId?: string; offset: number; visible: boolean } | undefined;
  let lastTextCaretLocation: Extract<EngineResponse, { type: "text-caret-position" }> | undefined;
  function syncTextCaret(): void {
    return operations.syncTextCaret(context);
  }
  const previewRaycaster = new THREE.Raycaster();
  const previewPointer = new THREE.Vector2();
  const activePickRoots: THREE.Object3D[] = [];
  const previewPickRoots: THREE.Object3D[] = [];
  const activeHierarchyIds = new Set<string>();
  const modelTintScratch = new THREE.Color();
  const modelEffectColorScratch = new THREE.Color();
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
  function closeVideoFrames(frames: VideoFrame[]): void {
    return operations.closeVideoFrames(context, frames);
  }
  function deferPreviewFrameRelease(frames: VideoFrame[]): void {
    return operations.deferPreviewFrameRelease(context, frames);
  }
  function completePreviewPresentation(retiredFrames: VideoFrame[]): void {
    return operations.completePreviewPresentation(context, retiredFrames);
  }
  function resolveImageTexture(
    assetId: string,
    usage: "color" | "data" | "normal" | "background" | "environment",
  ): THREE.Texture<unknown, THREE.TextureEventMap> | undefined {
    return operations.resolveImageTexture(context, assetId, usage);
  }
  function previewFrameKey(time: number, fps = previewFps): string {
    return operations.previewFrameKey(context, time, fps);
  }
  function invalidatePreviewCache(): void {
    return operations.invalidatePreviewCache(context);
  }
  function send(message: EngineResponse, transfer: Transferable[] = []): void {
    return operations.send(context, message, transfer);
  }
  let observedModuleRevision = 0;
  const pluginRuntime = new RendererPluginRuntime({
    context: () =>
      graphics ? { renderer: graphics.renderer, scene: graphics.scene, camera: graphics.camera } : undefined,
    requestRender: () => {
      if (observedModuleRevision !== pluginRuntime.registry.revision) {
        observedModuleRevision = pluginRuntime.registry.revision;
        sceneClipStructuralSignatures.clear();
      }
      invalidatePreviewCache();
      if (!playbackActive) scheduleStoppedPreview();
    },
    state: (plugin) => send({ type: "plugin-state", plugin }),
  });
  function flushCacheStatus(): void {
    return operations.flushCacheStatus(context);
  }
  function rebalanceMemory(state = mediaBuffer.state()): {
    totalEstimatedBytes: number;
    totalBudgetBytes: number;
    renderTargetBytes: number;
  } {
    return operations.rebalanceMemory(context, state);
  }
  function cacheStatus(immediate = false): void {
    return operations.cacheStatus(context, immediate);
  }
  async function initialize(message: Extract<EngineRequest, { type: "init" }>): Promise<void> {
    return operations.initialize(context, message);
  }
  async function replaceCanvas(
    nextCanvas: OffscreenCanvas,
    nextWidth: number,
    nextHeight: number,
    nextDpr: number,
  ): Promise<void> {
    return operations.replaceCanvas(context, nextCanvas, nextWidth, nextHeight, nextDpr);
  }
  async function recoverRenderer(): Promise<void> {
    return operations.recoverRenderer(context);
  }
  function setupEncoder(): void {
    return operations.setupEncoder(context);
  }
  function encodePreviewFrame(source: VideoFrame, time: number, fps: number): boolean {
    return operations.encodePreviewFrame(context, source, time, fps);
  }
  function ensureCachedPreviewSurface(): CachedPreviewSurface {
    return operations.ensureCachedPreviewSurface(context);
  }
  async function decodeCachedFrame(unit: PreviewAccessUnit): Promise<VideoFrame | null> {
    return operations.decodeCachedFrame(context, unit);
  }
  function resetPreviewDecoder(): void {
    return operations.resetPreviewDecoder(context);
  }
  async function renderCachedPreview(
    time: number,
    fps: number,
    isCurrent: () => boolean = () => true,
  ): Promise<boolean> {
    return operations.renderCachedPreview(context, time, fps, isCurrent);
  }
  function removeVideoSurface(id: string): void {
    return operations.removeVideoSurface(context, id);
  }
  function disposeVideoSurface(id: string, surface: VideoSurface): void {
    return operations.disposeVideoSurface(context, id, surface);
  }
  function fittedPlaneSize(aspect: number): {
    width: number;
    height: number;
  } {
    return operations.fittedPlaneSize(context, aspect);
  }
  function visualEffectSignature(clip: RenderClip): string {
    return operations.visualEffectSignature(context, clip);
  }
  function applyColorGrading(input: any, grading: RenderClip["colorGrading"], bindings: EffectColorBindings): any {
    return operations.applyColorGrading(context, input, grading, bindings);
  }
  function createVisualMaterial(texture: THREE.Texture, clip: RenderClip): THREE.MeshBasicNodeMaterial {
    return operations.createVisualMaterial(context, texture, clip);
  }
  function meshDeformedPosition(
    effects: readonly ClipEffect[],
    filterMasks = createFilterRegionNodeCache(),
    bindings = new EffectColorBindings(),
  ): any {
    return operations.meshDeformedPosition(context, effects, filterMasks, bindings);
  }
  function needsDenseVisualGeometry(clip: RenderClip): boolean {
    return operations.needsDenseVisualGeometry(context, clip);
  }
  function createVisualPlaneGeometry(
    width: number,
    height: number,
    clip: RenderClip,
    offsetX = 0,
    offsetY = 0,
  ): THREE.PlaneGeometry {
    return operations.createVisualPlaneGeometry(context, width, height, clip, offsetX, offsetY);
  }
  function refreshVisualMaterial(surface: VideoSurface | ImageSurface, clip: RenderClip): void {
    return operations.refreshVisualMaterial(context, surface, clip);
  }
  function ensureVideoSurface(clip: RenderClip, aspect: number): VideoSurface {
    return operations.ensureVideoSurface(context, clip, aspect);
  }
  function applyVisualTransform(mesh: THREE.Object3D, material: THREE.Material, clip: RenderClip): void {
    return operations.applyVisualTransform(context, mesh, material, clip);
  }
  function applyTextureCrop(
    surface: VideoSurface | ImageSurface,
    clip: RenderClip,
    sourceWidth: number,
    sourceHeight: number,
  ): void {
    return operations.applyTextureCrop(context, surface, clip, sourceWidth, sourceHeight);
  }
  async function decodeVideoSurfaceSample(
    surface: VideoSurface,
    runtime: MediaRuntime,
    requestedTime: number,
    sequential: boolean,
  ): Promise<VideoSample | null> {
    return operations.decodeVideoSurfaceSample(context, surface, runtime, requestedTime, sequential);
  }
  function closeVideoSampleCursors(): void {
    return operations.closeVideoSampleCursors(context);
  }
  async function updateVideoSurfaces(
    time: number,
    frame: RenderFrameIndex,
    mode: "seek" | "playback" | "export" = "seek",
    isCurrent: () => boolean = () => true,
  ): Promise<{
    retiredFrames: VideoFrame[];
    readyClipIds: {
      clipId: string;
      timestamp: number;
    }[];
    samplesToClose: (VideoSample | null)[];
  }> {
    return operations.updateVideoSurfaces(context, time, frame, mode, isCurrent);
  }
  function removeImageSurface(id: string): void {
    return operations.removeImageSurface(context, id);
  }
  function disposeImageSurface(id: string, surface: ImageSurface): void {
    return operations.disposeImageSurface(context, id, surface);
  }
  function ensureImageSurface(clip: RenderClip, runtime: ImageRuntime): ImageSurface {
    return operations.ensureImageSurface(context, clip, runtime);
  }
  function updateImageSurfaces(frame: RenderFrameIndex): boolean {
    return operations.updateImageSurfaces(context, frame);
  }
  function removeModelSurface(id: string): void {
    return operations.removeModelSurface(context, id);
  }
  function disposeModelSurface(id: string, surface: ModelSurface): void {
    return operations.disposeModelSurface(context, id, surface);
  }
  function ensureModelSurface(clip: RenderClip, runtime: ModelRuntime): ModelSurface {
    return operations.ensureModelSurface(context, clip, runtime);
  }
  function applyModelTransform(surface: ModelSurface, clip: RenderClip): void {
    return operations.applyModelTransform(context, surface, clip);
  }
  function applyModelColorGrading(color: THREE.Color, grading: RenderClip["colorGrading"]): void {
    return operations.applyModelColorGrading(context, color, grading);
  }
  function applyColorContrast(color: THREE.Color, amount: number): void {
    return operations.applyColorContrast(context, color, amount);
  }
  function applyColorSaturation(color: THREE.Color, amount: number): void {
    return operations.applyColorSaturation(context, color, amount);
  }
  function applyColorGamma(color: THREE.Color, gamma: number): void {
    return operations.applyColorGamma(context, color, gamma);
  }
  function applyModelMeshDeformation(surface: ModelSurface, effects: readonly ClipEffect[]): void {
    return operations.applyModelMeshDeformation(context, surface, effects);
  }
  function updateModelSurfaces(time: number, frame: RenderFrameIndex): void {
    return operations.updateModelSurfaces(context, time, frame);
  }
  function modelAnimationLayers(
    clip: RenderClip,
    runtime: ModelRuntime,
  ): import("../domain/render-types").ModelAnimationLayerSpec[] {
    return operations.modelAnimationLayers(context, clip, runtime);
  }
  function evaluateModelAnimation(surface: ModelSurface, clip: RenderClip, runtime: ModelRuntime, time: number): void {
    return operations.evaluateModelAnimation(context, surface, clip, runtime, time);
  }
  function modelAnimationLayerTime(time: number, duration: number, loop: "once" | "repeat" | "pingpong"): number {
    return operations.modelAnimationLayerTime(context, time, duration, loop);
  }
  const bonePoseEuler = new THREE.Euler();
  const bonePoseQuaternion = new THREE.Quaternion();
  const bonePoseVector = new THREE.Vector3();
  function applyModelBonePoses(surface: ModelSurface, clip: RenderClip): void {
    return operations.applyModelBonePoses(context, surface, clip);
  }
  function modelBonePath(bone: THREE.Bone, root: THREE.Object3D): string {
    return operations.modelBonePath(context, bone, root);
  }
  function collectModelBoneNames(root: THREE.Object3D): string[] {
    return operations.collectModelBoneNames(context, root);
  }
  function parkTimelineRoot(root: THREE.Object3D): void {
    return operations.parkTimelineRoot(context, root);
  }
  function canParentObject(object: THREE.Object3D, parent: THREE.Object3D): boolean {
    return operations.canParentObject(context, object, parent);
  }
  function removeParticleSurface(id: string): void {
    return operations.removeParticleSurface(context, id);
  }
  function ensureParticleSurface(clip: RenderClip): ParticleSurface {
    return operations.ensureParticleSurface(context, clip);
  }
  function updateParticleSurfaces(time: number, frame: RenderFrameIndex, renderer = graphics?.renderer): void {
    return operations.updateParticleSurfaces(context, time, frame, renderer);
  }
  async function updateTimelineSceneObjects(frame: RenderFrameIndex): Promise<boolean> {
    return operations.updateTimelineSceneObjects(context, frame);
  }
  function sceneObjectStructuralSignature(object: SceneObjectSpec): string {
    return operations.sceneObjectStructuralSignature(context, object);
  }
  function reportActiveSceneObjectCount(): void {
    return operations.reportActiveSceneObjectCount(context);
  }
  function clipPickResult(clipId: string): PreviewPickResult {
    return operations.clipPickResult(context, clipId);
  }
  function pickSceneObject(ndcX: number, ndcY: number): PreviewPickResult {
    return operations.pickSceneObject(context, ndcX, ndcY);
  }
  function cameraHandleKind(hitObject: THREE.Object3D): CameraHandleKind | undefined {
    return operations.cameraHandleKind(context, hitObject);
  }
  function comparePickIntersections(a: THREE.Intersection, b: THREE.Intersection): number {
    return operations.comparePickIntersections(context, a, b);
  }
  function unregisterTimelineRoot(root: THREE.Object3D): void {
    return operations.unregisterTimelineRoot(context, root);
  }
  function applyTimelineHierarchy(clips: RenderClip[]): void {
    return operations.applyTimelineHierarchy(context, clips);
  }
  function worldVisible(object: THREE.Object3D): boolean {
    return operations.worldVisible(context, object);
  }
  function applyExportFrameSettings(
    renderer: THREE.WebGPURenderer,
    camera: THREE.OrthographicCamera | THREE.PerspectiveCamera,
    settings: SceneSettings,
    width: number,
    height: number,
  ): void {
    return operations.applyExportFrameSettings(context, renderer, camera, settings, width, height);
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
  function createRenderFrameIndex(clips: RenderClip[], time: number, focusClipId?: string): RenderFrameIndex {
    return operations.createRenderFrameIndex(context, clips, time, focusClipId);
  }
  function currentRenderTimeline(): RenderClip[] {
    return operations.currentRenderTimeline(context);
  }
  async function preloadTimelineObjects(): Promise<void> {
    return operations.preloadTimelineObjects(context);
  }
  async function renderRealtime(
    time: number,
    capturePreview: boolean,
    clips: RenderClip[] = [],
    focusClipId?: string,
    isCurrent: () => boolean = () => true,
  ): Promise<{
    frameMs: number;
    videoFramesReady: number;
  }> {
    return operations.renderRealtime(context, time, capturePreview, clips, focusClipId, isCurrent);
  }
  async function render(
    time: number,
    shouldCache: boolean,
    mode: "realtime" | "playback",
    fps: number,
    focusClipId = previewFocusClipId,
    revision = appliedPreviewRenderRevision,
  ): Promise<
    | {
        previewSource: "cache";
      }
    | {
        previewSource: "realtime";
        videoFramesReady?: number | undefined;
      }
    | undefined
  > {
    return operations.render(context, time, shouldCache, mode, fps, focusClipId, revision);
  }
  function detachAssetInstances(assetId: string): void {
    return operations.detachAssetInstances(context, assetId);
  }
  function sendMediaBufferState(state = mediaBuffer.state()): void {
    return operations.sendMediaBufferState(context, state);
  }
  function reconcileMediaBuffer(): void {
    return operations.reconcileMediaBuffer(context);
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
  function flushAssetPublications(): void {
    return operations.flushAssetPublications(context);
  }
  async function hydrateBufferedAsset(assetId: string, publish: AssetPublication = publishAssetNow): Promise<void> {
    return operations.hydrateBufferedAsset(context, assetId, publish);
  }
  async function loadRequestedMediaBufferAsset(
    message: Extract<EngineRequest, { type: "media-buffer-load" }>,
  ): Promise<void> {
    return operations.loadRequestedMediaBufferAsset(context, message);
  }
  async function hydrateMedia(
    assetId: string,
    publish: AssetPublication = publishAssetNow,
  ): Promise<{
    duration: number;
    width: number | undefined;
    height: number | undefined;
    codec: string | undefined;
    hasAudio: boolean;
    sourceProfile: import("../domain/render-types").SourceIoProfile;
  }> {
    return operations.hydrateMedia(context, assetId, publish);
  }
  async function getThumbnailMediaRuntime(assetId: string): Promise<MediaRuntime> {
    return operations.getThumbnailMediaRuntime(context, assetId);
  }
  async function getWaveformMediaRuntime(assetId: string): Promise<MediaRuntime> {
    return operations.getWaveformMediaRuntime(context, assetId);
  }
  async function inspectMedia(message: Extract<EngineRequest, { type: "inspect-media" }>): Promise<void> {
    return operations.inspectMedia(context, message);
  }
  function releaseMedia(assetId: string): void {
    return operations.releaseMedia(context, assetId);
  }
  async function decodeAudioPreview(message: Extract<EngineRequest, { type: "decode-audio-preview" }>): Promise<void> {
    return operations.decodeAudioPreview(context, message);
  }
  async function createMediaThumbnail(message: Extract<EngineRequest, { type: "media-thumbnail" }>): Promise<void> {
    return operations.createMediaThumbnail(context, message);
  }
  async function getTimelineThumbnailBlob(
    assetId: string,
    requestedTime: number,
    requestedWidth: number,
    requestedHeight: number,
    dedicatedVideoRuntime = false,
    requestId?: string,
  ): Promise<Blob> {
    return operations.getTimelineThumbnailBlob(
      context,
      assetId,
      requestedTime,
      requestedWidth,
      requestedHeight,
      dedicatedVideoRuntime,
      requestId,
    );
  }
  function assertThumbnailRequestActive(requestId: string): void {
    return operations.assertThumbnailRequestActive(context, requestId);
  }
  function sendThumbnailBitmap(requestId: string, bitmap: ImageBitmap): void {
    return operations.sendThumbnailBitmap(context, requestId, bitmap);
  }
  async function encodeTimelineThumbnail(
    image: ImageBitmap | undefined,
    runtime: MediaRuntime | undefined,
    time: number,
    width: number,
    height: number,
    requestId?: string,
  ): Promise<Blob> {
    return operations.encodeTimelineThumbnail(context, image, runtime, time, width, height, requestId);
  }
  function trimTimelineThumbnailCache(): void {
    return operations.trimTimelineThumbnailCache(context);
  }
  function evictTimelineThumbnails(assetId: string): void {
    return operations.evictTimelineThumbnails(context, assetId);
  }
  async function createHdrPreviewBitmap(texture: THREE.DataTexture): Promise<ImageBitmap> {
    return operations.createHdrPreviewBitmap(context, texture);
  }
  function linearHdrToByte(value: number): number {
    return operations.linearHdrToByte(context, value);
  }
  async function hydrateImage(
    assetId: string,
    publish: AssetPublication = publishAssetNow,
  ): Promise<{
    duration: number;
    width: number;
    height: number;
    codec: string;
    sourceProfile: import("../domain/render-types").SourceIoProfile;
  }> {
    return operations.hydrateImage(context, assetId, publish);
  }
  async function inspectImage(message: Extract<EngineRequest, { type: "inspect-image" }>): Promise<void> {
    return operations.inspectImage(context, message);
  }
  async function hydrateSvgImage(
    assetId: string,
    svg: SvgAssetSpec,
    publish: AssetPublication = publishAssetNow,
  ): Promise<{
    duration: number;
    width: number;
    height: number;
    codec: string;
    sourceProfile: import("../domain/render-types").SourceIoProfile;
  }> {
    return operations.hydrateSvgImage(context, assetId, svg, publish);
  }
  function disposeModelRuntime(runtime: ModelRuntime): void {
    return operations.disposeModelRuntime(context, runtime);
  }
  async function hydrateModel(
    assetId: string,
    publish: AssetPublication = publishAssetNow,
  ): Promise<{
    duration: number;
    codec: string;
    animationNames: string[];
    boneNames: string[];
    sourceProfile: import("../domain/render-types").SourceIoProfile;
  }> {
    return operations.hydrateModel(context, assetId, publish);
  }
  async function inspectModel(message: Extract<EngineRequest, { type: "inspect-model" }>): Promise<void> {
    return operations.inspectModel(context, message);
  }
  async function createExportAudioCursors(
    message: Extract<EngineRequest, { type: "export" }>,
    duration: number,
  ): Promise<ExportAudioCursor[]> {
    return operations.createExportAudioCursors(context, message, duration);
  }
  function exportHasAudio(message: Extract<EngineRequest, { type: "export" }>, duration: number): boolean {
    return operations.exportHasAudio(context, message, duration);
  }
  async function encodeExportAudio(
    source: AudioSampleSource,
    message: Extract<EngineRequest, { type: "export" }>,
    duration: number,
  ): Promise<void> {
    return operations.encodeExportAudio(context, source, message, duration);
  }
  async function exportVideo(message: Extract<EngineRequest, { type: "export" }>): Promise<void> {
    return operations.exportVideo(context, message);
  }
  async function exportStill(message: Extract<EngineRequest, { type: "export-still" }>): Promise<void> {
    return operations.exportStill(context, message);
  }
  async function exportStillFrame(message: Extract<EngineRequest, { type: "export-still" }>): Promise<void> {
    return operations.exportStillFrame(context, message);
  }
  function applyTimelineSnapshot(snapshot: TimelineSnapshot): void {
    return operations.applyTimelineSnapshot(context, snapshot);
  }
  function applyTimelinePatch(patch: TimelinePatch): void {
    return operations.applyTimelinePatch(context, patch);
  }
  function invalidateTimelineRanges(ranges: Array<{ start: number; end: number }>): void {
    return operations.invalidateTimelineRanges(context, ranges);
  }
  function applySceneSettingsPatch(
    patch: NonNullable<Extract<EngineRequest, { type: "render" }>["sceneSettingsPatch"]>,
  ): void {
    return operations.applySceneSettingsPatch(context, patch);
  }
  async function resetProjectResources(generation: number): Promise<void> {
    return operations.resetProjectResources(context, generation);
  }
  async function handleMessage(message: EngineRequest): Promise<void> {
    return operations.handleMessage(context, message);
  }
  let stoppedPreviewScheduled = false;
  function scheduleStoppedPreview(): void {
    return operations.scheduleStoppedPreview(context);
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
  async function drainMessages(): Promise<void> {
    return operations.drainMessages(context);
  }
  function runBackground(message: EngineRequest): Promise<void> {
    return operations.runBackground(context, message);
  }
  function enqueueMessage(message: EngineRequest): void {
    return operations.enqueueMessage(context, message);
  }
  const context: WorkerContext = {
    ...workerDefaults,
    get VideoFrame() {
      return globalThis.VideoFrame;
    },
    get ImageData() {
      return globalThis.ImageData;
    },
    get worker() {
      return worker;
    },
    get canceledExports() {
      return canceledExports;
    },
    get exportMediaFiles() {
      return exportMediaFiles;
    },
    get exportWriteBridge() {
      return exportWriteBridge;
    },
    set exportWriteBridge(value: WorkerContext["exportWriteBridge"]) {
      exportWriteBridge = value;
    },
    get exportAssetSignature() {
      return exportAssetSignature;
    },
    set exportAssetSignature(value: WorkerContext["exportAssetSignature"]) {
      exportAssetSignature = value;
    },
    get fullResolutionImages() {
      return fullResolutionImages;
    },
    set fullResolutionImages(value: WorkerContext["fullResolutionImages"]) {
      fullResolutionImages = value;
    },
    get exclusiveMediaOperation() {
      return exclusiveMediaOperation;
    },
    set exclusiveMediaOperation(value: WorkerContext["exclusiveMediaOperation"]) {
      exclusiveMediaOperation = value;
    },
    get exportVideoTime() {
      return exportVideoTime;
    },
    set exportVideoTime(value: WorkerContext["exportVideoTime"]) {
      exportVideoTime = value;
    },
    get channelPort() {
      return channelPort;
    },
    set channelPort(value: WorkerContext["channelPort"]) {
      channelPort = value;
    },
    get projectGeneration() {
      return projectGeneration;
    },
    set projectGeneration(value: WorkerContext["projectGeneration"]) {
      projectGeneration = value;
    },
    get requestedGeneration() {
      return requestedGeneration;
    },
    set requestedGeneration(value: WorkerContext["requestedGeneration"]) {
      requestedGeneration = value;
    },
    get backgroundOperations() {
      return backgroundOperations;
    },
    get cache() {
      return cache;
    },
    get previewContentRevision() {
      return previewContentRevision;
    },
    set previewContentRevision(value: WorkerContext["previewContentRevision"]) {
      previewContentRevision = value;
    },
    get encoderSession() {
      return encoderSession;
    },
    set encoderSession(value: WorkerContext["encoderSession"]) {
      encoderSession = value;
    },
    get previewEncodeSequence() {
      return previewEncodeSequence;
    },
    set previewEncodeSequence(value: WorkerContext["previewEncodeSequence"]) {
      previewEncodeSequence = value;
    },
    get encoderSize() {
      return encoderSize;
    },
    set encoderSize(value: WorkerContext["encoderSize"]) {
      encoderSize = value;
    },
    get previewEncodeTickets() {
      return previewEncodeTickets;
    },
    get decodedPreviewQueue() {
      return decodedPreviewQueue;
    },
    get ramPreviewEnabled() {
      return ramPreviewEnabled;
    },
    set ramPreviewEnabled(value: WorkerContext["ramPreviewEnabled"]) {
      ramPreviewEnabled = value;
    },
    get requestedPreviewMaxBytes() {
      return requestedPreviewMaxBytes;
    },
    set requestedPreviewMaxBytes(value: WorkerContext["requestedPreviewMaxBytes"]) {
      requestedPreviewMaxBytes = value;
    },
    get WORKER_MEMORY_BUDGET() {
      return WORKER_MEMORY_BUDGET;
    },
    get memoryPreviewScale() {
      return memoryPreviewScale;
    },
    set memoryPreviewScale(value: WorkerContext["memoryPreviewScale"]) {
      memoryPreviewScale = value;
    },
    get canvas() {
      return canvas;
    },
    set canvas(value: WorkerContext["canvas"]) {
      canvas = value;
    },
    get graphics() {
      return graphics;
    },
    set graphics(value: WorkerContext["graphics"]) {
      graphics = value;
    },
    get sceneCore() {
      return sceneCore;
    },
    set sceneCore(value: WorkerContext["sceneCore"]) {
      sceneCore = value;
    },
    get transformHandles() {
      return transformHandles;
    },
    set transformHandles(value: WorkerContext["transformHandles"]) {
      transformHandles = value;
    },
    get cameraHandles() {
      return cameraHandles;
    },
    set cameraHandles(value: WorkerContext["cameraHandles"]) {
      cameraHandles = value;
    },
    get timelineParkingRoot() {
      return timelineParkingRoot;
    },
    set timelineParkingRoot(value: WorkerContext["timelineParkingRoot"]) {
      timelineParkingRoot = value;
    },
    get transformHandleClipId() {
      return transformHandleClipId;
    },
    set transformHandleClipId(value: WorkerContext["transformHandleClipId"]) {
      transformHandleClipId = value;
    },
    get cameraHandlesVisible() {
      return cameraHandlesVisible;
    },
    set cameraHandlesVisible(value: WorkerContext["cameraHandlesVisible"]) {
      cameraHandlesVisible = value;
    },
    get width() {
      return width;
    },
    set width(value: WorkerContext["width"]) {
      width = value;
    },
    get height() {
      return height;
    },
    set height(value: WorkerContext["height"]) {
      height = value;
    },
    get dpr() {
      return dpr;
    },
    set dpr(value: WorkerContext["dpr"]) {
      dpr = value;
    },
    get encoder() {
      return encoder;
    },
    set encoder(value: WorkerContext["encoder"]) {
      encoder = value;
    },
    get recoveringGraphics() {
      return recoveringGraphics;
    },
    set recoveringGraphics(value: WorkerContext["recoveringGraphics"]) {
      recoveringGraphics = value;
    },
    get previewFps() {
      return previewFps;
    },
    set previewFps(value: WorkerContext["previewFps"]) {
      previewFps = value;
    },
    get lastTimelineTime() {
      return lastTimelineTime;
    },
    set lastTimelineTime(value: WorkerContext["lastTimelineTime"]) {
      lastTimelineTime = value;
    },
    get previewFocusClipId() {
      return previewFocusClipId;
    },
    set previewFocusClipId(value: WorkerContext["previewFocusClipId"]) {
      previewFocusClipId = value;
    },
    get previewView() {
      return previewView;
    },
    set previewView(value: WorkerContext["previewView"]) {
      previewView = value;
    },
    get lastRendererStatsAt() {
      return lastRendererStatsAt;
    },
    set lastRendererStatsAt(value: WorkerContext["lastRendererStatsAt"]) {
      lastRendererStatsAt = value;
    },
    get playbackActive() {
      return playbackActive;
    },
    set playbackActive(value: WorkerContext["playbackActive"]) {
      playbackActive = value;
    },
    get previewRenderRevision() {
      return previewRenderRevision;
    },
    set previewRenderRevision(value: WorkerContext["previewRenderRevision"]) {
      previewRenderRevision = value;
    },
    get appliedPreviewRenderRevision() {
      return appliedPreviewRenderRevision;
    },
    set appliedPreviewRenderRevision(value: WorkerContext["appliedPreviewRenderRevision"]) {
      appliedPreviewRenderRevision = value;
    },
    get cacheStatusTimer() {
      return cacheStatusTimer;
    },
    set cacheStatusTimer(value: WorkerContext["cacheStatusTimer"]) {
      cacheStatusTimer = value;
    },
    get lastCacheStatus() {
      return lastCacheStatus;
    },
    set lastCacheStatus(value: WorkerContext["lastCacheStatus"]) {
      lastCacheStatus = value;
    },
    get lastMediaBufferStatus() {
      return lastMediaBufferStatus;
    },
    set lastMediaBufferStatus(value: WorkerContext["lastMediaBufferStatus"]) {
      lastMediaBufferStatus = value;
    },
    get sceneSettings() {
      return sceneSettings;
    },
    set sceneSettings(value: WorkerContext["sceneSettings"]) {
      sceneSettings = value;
    },
    get mediaRuntimes() {
      return mediaRuntimes;
    },
    get thumbnailMediaRuntimes() {
      return thumbnailMediaRuntimes;
    },
    get waveformMediaRuntimes() {
      return waveformMediaRuntimes;
    },
    get imageRuntimes() {
      return imageRuntimes;
    },
    get modelRuntimes() {
      return modelRuntimes;
    },
    get videoSurfaces() {
      return videoSurfaces;
    },
    get imageSurfaces() {
      return imageSurfaces;
    },
    get modelSurfaces() {
      return modelSurfaces;
    },
    get particleSurfaces() {
      return particleSurfaces;
    },
    get TIMELINE_THUMBNAIL_WEBP_QUALITY() {
      return TIMELINE_THUMBNAIL_WEBP_QUALITY;
    },
    get TIMELINE_THUMBNAIL_CACHE_MAX_BYTES() {
      return TIMELINE_THUMBNAIL_CACHE_MAX_BYTES;
    },
    get timelineThumbnailCache() {
      return timelineThumbnailCache;
    },
    get timelineThumbnailAssetRevisions() {
      return timelineThumbnailAssetRevisions;
    },
    get canceledThumbnailRequests() {
      return canceledThumbnailRequests;
    },
    get audioWaveformCache() {
      return audioWaveformCache;
    },
    get timelineThumbnailCacheBytes() {
      return timelineThumbnailCacheBytes;
    },
    set timelineThumbnailCacheBytes(value: WorkerContext["timelineThumbnailCacheBytes"]) {
      timelineThumbnailCacheBytes = value;
    },
    get timelineRoots() {
      return timelineRoots;
    },
    get textCaret() {
      return textCaret;
    },
    get textCaretState() {
      return textCaretState;
    },
    set textCaretState(value: WorkerContext["textCaretState"]) {
      textCaretState = value;
    },
    get lastTextCaretLocation() {
      return lastTextCaretLocation;
    },
    set lastTextCaretLocation(value: WorkerContext["lastTextCaretLocation"]) {
      lastTextCaretLocation = value;
    },
    get previewRaycaster() {
      return previewRaycaster;
    },
    get previewPointer() {
      return previewPointer;
    },
    get activePickRoots() {
      return activePickRoots;
    },
    get previewPickRoots() {
      return previewPickRoots;
    },
    get activeHierarchyIds() {
      return activeHierarchyIds;
    },
    get modelTintScratch() {
      return modelTintScratch;
    },
    get modelEffectColorScratch() {
      return modelEffectColorScratch;
    },
    get reportedVideoClips() {
      return reportedVideoClips;
    },
    get sceneClipSignatures() {
      return sceneClipSignatures;
    },
    get sceneClipStructuralSignatures() {
      return sceneClipStructuralSignatures;
    },
    get sceneObjectSignatureCache() {
      return sceneObjectSignatureCache;
    },
    get renderTimeline() {
      return renderTimeline;
    },
    get renderTimelineArray() {
      return renderTimelineArray;
    },
    set renderTimelineArray(value: WorkerContext["renderTimelineArray"]) {
      renderTimelineArray = value;
    },
    get renderTimelineArrayDirty() {
      return renderTimelineArrayDirty;
    },
    set renderTimelineArrayDirty(value: WorkerContext["renderTimelineArrayDirty"]) {
      renderTimelineArrayDirty = value;
    },
    get timelineRevision() {
      return timelineRevision;
    },
    set timelineRevision(value: WorkerContext["timelineRevision"]) {
      timelineRevision = value;
    },
    get standaloneObjects() {
      return standaloneObjects;
    },
    get bufferedAssets() {
      return bufferedAssets;
    },
    get mediaBuffer() {
      return mediaBuffer;
    },
    get reportedSceneObjectCount() {
      return reportedSceneObjectCount;
    },
    set reportedSceneObjectCount(value: WorkerContext["reportedSceneObjectCount"]) {
      reportedSceneObjectCount = value;
    },
    get reportedImageObjectCount() {
      return reportedImageObjectCount;
    },
    set reportedImageObjectCount(value: WorkerContext["reportedImageObjectCount"]) {
      reportedImageObjectCount = value;
    },
    get activeSceneObjectCount() {
      return activeSceneObjectCount;
    },
    set activeSceneObjectCount(value: WorkerContext["activeSceneObjectCount"]) {
      activeSceneObjectCount = value;
    },
    get activeModelObjectCount() {
      return activeModelObjectCount;
    },
    set activeModelObjectCount(value: WorkerContext["activeModelObjectCount"]) {
      activeModelObjectCount = value;
    },
    get activeParticleObjectCount() {
      return activeParticleObjectCount;
    },
    set activeParticleObjectCount(value: WorkerContext["activeParticleObjectCount"]) {
      activeParticleObjectCount = value;
    },
    get cachedPreviewSurface() {
      return cachedPreviewSurface;
    },
    set cachedPreviewSurface(value: WorkerContext["cachedPreviewSurface"]) {
      cachedPreviewSurface = value;
    },
    get presentedPreviewFrame() {
      return presentedPreviewFrame;
    },
    get cachedPreviewScene() {
      return cachedPreviewScene;
    },
    get cachedPreviewCamera() {
      return cachedPreviewCamera;
    },
    get deferredPreviewFrames() {
      return deferredPreviewFrames;
    },
    set deferredPreviewFrames(value: WorkerContext["deferredPreviewFrames"]) {
      deferredPreviewFrames = value;
    },
    get frameRetirement() {
      return frameRetirement;
    },
    get previewPerformance() {
      return previewPerformance;
    },
    get adaptivePreviewQuality() {
      return adaptivePreviewQuality;
    },
    get frameTiming() {
      return frameTiming;
    },
    set frameTiming(value: WorkerContext["frameTiming"]) {
      frameTiming = value;
    },
    get latestGpuMs() {
      return latestGpuMs;
    },
    set latestGpuMs(value: WorkerContext["latestGpuMs"]) {
      latestGpuMs = value;
    },
    get gpuTimingPending() {
      return gpuTimingPending;
    },
    set gpuTimingPending(value: WorkerContext["gpuTimingPending"]) {
      gpuTimingPending = value;
    },
    get lastGpuTimingAt() {
      return lastGpuTimingAt;
    },
    set lastGpuTimingAt(value: WorkerContext["lastGpuTimingAt"]) {
      lastGpuTimingAt = value;
    },
    get frameTimingLastSubmitMs() {
      return frameTimingLastSubmitMs;
    },
    set frameTimingLastSubmitMs(value: WorkerContext["frameTimingLastSubmitMs"]) {
      frameTimingLastSubmitMs = value;
    },
    get lastPreviewCaptureMs() {
      return lastPreviewCaptureMs;
    },
    set lastPreviewCaptureMs(value: WorkerContext["lastPreviewCaptureMs"]) {
      lastPreviewCaptureMs = value;
    },
    get previewDecoder() {
      return previewDecoder;
    },
    set previewDecoder(value: WorkerContext["previewDecoder"]) {
      previewDecoder = value;
    },
    get previewDecoderSize() {
      return previewDecoderSize;
    },
    set previewDecoderSize(value: WorkerContext["previewDecoderSize"]) {
      previewDecoderSize = value;
    },
    get pendingPreviewDecode() {
      return pendingPreviewDecode;
    },
    set pendingPreviewDecode(value: WorkerContext["pendingPreviewDecode"]) {
      pendingPreviewDecode = value;
    },
    get previewDecodeFlushTimer() {
      return previewDecodeFlushTimer;
    },
    set previewDecodeFlushTimer(value: WorkerContext["previewDecodeFlushTimer"]) {
      previewDecodeFlushTimer = value;
    },
    get pluginRuntime() {
      return pluginRuntime;
    },
    get bonePoseEuler() {
      return bonePoseEuler;
    },
    get bonePoseQuaternion() {
      return bonePoseQuaternion;
    },
    get bonePoseVector() {
      return bonePoseVector;
    },
    get reusableRenderFrameIndex() {
      return reusableRenderFrameIndex;
    },
    get publishAssetNow() {
      return publishAssetNow;
    },
    get pendingAssetPublications() {
      return pendingAssetPublications;
    },
    get assetPreparationLane() {
      return assetPreparationLane;
    },
    get stoppedPreviewScheduled() {
      return stoppedPreviewScheduled;
    },
    set stoppedPreviewScheduled(value: WorkerContext["stoppedPreviewScheduled"]) {
      stoppedPreviewScheduled = value;
    },
    get messageQueue() {
      return messageQueue;
    },
    get drainingMessages() {
      return drainingMessages;
    },
    set drainingMessages(value: WorkerContext["drainingMessages"]) {
      drainingMessages = value;
    },
    get activeQueuedMessage() {
      return activeQueuedMessage;
    },
    set activeQueuedMessage(value: WorkerContext["activeQueuedMessage"]) {
      activeQueuedMessage = value;
    },
    get timelineThumbnailLane() {
      return timelineThumbnailLane;
    },
    get audioWaveformLane() {
      return audioWaveformLane;
    },
    get createExportTarget() {
      return createExportTarget;
    },
    get prepareExportAssets() {
      return prepareExportAssets;
    },
    get exportAudioSamples() {
      return exportAudioSamples;
    },
    get denyExternalConnections() {
      return denyExternalConnections;
    },
    get createMediaInput() {
      return createMediaInput;
    },
    get disposeMediaRuntime() {
      return disposeMediaRuntime;
    },
    get syncTextCaret() {
      return syncTextCaret;
    },
    get closeVideoFrames() {
      return closeVideoFrames;
    },
    get deferPreviewFrameRelease() {
      return deferPreviewFrameRelease;
    },
    get completePreviewPresentation() {
      return completePreviewPresentation;
    },
    get resolveImageTexture() {
      return resolveImageTexture;
    },
    get previewFrameKey() {
      return previewFrameKey;
    },
    get invalidatePreviewCache() {
      return invalidatePreviewCache;
    },
    get send() {
      return send;
    },
    get flushCacheStatus() {
      return flushCacheStatus;
    },
    get rebalanceMemory() {
      return rebalanceMemory;
    },
    get cacheStatus() {
      return cacheStatus;
    },
    get initialize() {
      return initialize;
    },
    get replaceCanvas() {
      return replaceCanvas;
    },
    get recoverRenderer() {
      return recoverRenderer;
    },
    get setupEncoder() {
      return setupEncoder;
    },
    get encodePreviewFrame() {
      return encodePreviewFrame;
    },
    get ensureCachedPreviewSurface() {
      return ensureCachedPreviewSurface;
    },
    get decodeCachedFrame() {
      return decodeCachedFrame;
    },
    get resetPreviewDecoder() {
      return resetPreviewDecoder;
    },
    get renderCachedPreview() {
      return renderCachedPreview;
    },
    get removeVideoSurface() {
      return removeVideoSurface;
    },
    get disposeVideoSurface() {
      return disposeVideoSurface;
    },
    get fittedPlaneSize() {
      return fittedPlaneSize;
    },
    get visualEffectSignature() {
      return visualEffectSignature;
    },
    get applyColorGrading() {
      return applyColorGrading;
    },
    get createVisualMaterial() {
      return createVisualMaterial;
    },
    get meshDeformedPosition() {
      return meshDeformedPosition;
    },
    get needsDenseVisualGeometry() {
      return needsDenseVisualGeometry;
    },
    get createVisualPlaneGeometry() {
      return createVisualPlaneGeometry;
    },
    get refreshVisualMaterial() {
      return refreshVisualMaterial;
    },
    get ensureVideoSurface() {
      return ensureVideoSurface;
    },
    get applyVisualTransform() {
      return applyVisualTransform;
    },
    get applyTextureCrop() {
      return applyTextureCrop;
    },
    get decodeVideoSurfaceSample() {
      return decodeVideoSurfaceSample;
    },
    get closeVideoSampleCursors() {
      return closeVideoSampleCursors;
    },
    get updateVideoSurfaces() {
      return updateVideoSurfaces;
    },
    get removeImageSurface() {
      return removeImageSurface;
    },
    get disposeImageSurface() {
      return disposeImageSurface;
    },
    get ensureImageSurface() {
      return ensureImageSurface;
    },
    get updateImageSurfaces() {
      return updateImageSurfaces;
    },
    get removeModelSurface() {
      return removeModelSurface;
    },
    get disposeModelSurface() {
      return disposeModelSurface;
    },
    get ensureModelSurface() {
      return ensureModelSurface;
    },
    get applyModelTransform() {
      return applyModelTransform;
    },
    get applyModelColorGrading() {
      return applyModelColorGrading;
    },
    get applyColorContrast() {
      return applyColorContrast;
    },
    get applyColorSaturation() {
      return applyColorSaturation;
    },
    get applyColorGamma() {
      return applyColorGamma;
    },
    get applyModelMeshDeformation() {
      return applyModelMeshDeformation;
    },
    get updateModelSurfaces() {
      return updateModelSurfaces;
    },
    get modelAnimationLayers() {
      return modelAnimationLayers;
    },
    get evaluateModelAnimation() {
      return evaluateModelAnimation;
    },
    get modelAnimationLayerTime() {
      return modelAnimationLayerTime;
    },
    get applyModelBonePoses() {
      return applyModelBonePoses;
    },
    get modelBonePath() {
      return modelBonePath;
    },
    get collectModelBoneNames() {
      return collectModelBoneNames;
    },
    get parkTimelineRoot() {
      return parkTimelineRoot;
    },
    get canParentObject() {
      return canParentObject;
    },
    get removeParticleSurface() {
      return removeParticleSurface;
    },
    get ensureParticleSurface() {
      return ensureParticleSurface;
    },
    get updateParticleSurfaces() {
      return updateParticleSurfaces;
    },
    get updateTimelineSceneObjects() {
      return updateTimelineSceneObjects;
    },
    get sceneObjectStructuralSignature() {
      return sceneObjectStructuralSignature;
    },
    get reportActiveSceneObjectCount() {
      return reportActiveSceneObjectCount;
    },
    get clipPickResult() {
      return clipPickResult;
    },
    get pickSceneObject() {
      return pickSceneObject;
    },
    get cameraHandleKind() {
      return cameraHandleKind;
    },
    get comparePickIntersections() {
      return comparePickIntersections;
    },
    get unregisterTimelineRoot() {
      return unregisterTimelineRoot;
    },
    get applyTimelineHierarchy() {
      return applyTimelineHierarchy;
    },
    get worldVisible() {
      return worldVisible;
    },
    get applyExportFrameSettings() {
      return applyExportFrameSettings;
    },
    get createRenderFrameIndex() {
      return createRenderFrameIndex;
    },
    get currentRenderTimeline() {
      return currentRenderTimeline;
    },
    get preloadTimelineObjects() {
      return preloadTimelineObjects;
    },
    get renderRealtime() {
      return renderRealtime;
    },
    get render() {
      return render;
    },
    get detachAssetInstances() {
      return detachAssetInstances;
    },
    get sendMediaBufferState() {
      return sendMediaBufferState;
    },
    get reconcileMediaBuffer() {
      return reconcileMediaBuffer;
    },
    get flushAssetPublications() {
      return flushAssetPublications;
    },
    get hydrateBufferedAsset() {
      return hydrateBufferedAsset;
    },
    get loadRequestedMediaBufferAsset() {
      return loadRequestedMediaBufferAsset;
    },
    get hydrateMedia() {
      return hydrateMedia;
    },
    get getThumbnailMediaRuntime() {
      return getThumbnailMediaRuntime;
    },
    get getWaveformMediaRuntime() {
      return getWaveformMediaRuntime;
    },
    get inspectMedia() {
      return inspectMedia;
    },
    get releaseMedia() {
      return releaseMedia;
    },
    get decodeAudioPreview() {
      return decodeAudioPreview;
    },
    get createMediaThumbnail() {
      return createMediaThumbnail;
    },
    get getTimelineThumbnailBlob() {
      return getTimelineThumbnailBlob;
    },
    get assertThumbnailRequestActive() {
      return assertThumbnailRequestActive;
    },
    get sendThumbnailBitmap() {
      return sendThumbnailBitmap;
    },
    get encodeTimelineThumbnail() {
      return encodeTimelineThumbnail;
    },
    get trimTimelineThumbnailCache() {
      return trimTimelineThumbnailCache;
    },
    get evictTimelineThumbnails() {
      return evictTimelineThumbnails;
    },
    get createHdrPreviewBitmap() {
      return createHdrPreviewBitmap;
    },
    get linearHdrToByte() {
      return linearHdrToByte;
    },
    get hydrateImage() {
      return hydrateImage;
    },
    get inspectImage() {
      return inspectImage;
    },
    get hydrateSvgImage() {
      return hydrateSvgImage;
    },
    get disposeModelRuntime() {
      return disposeModelRuntime;
    },
    get hydrateModel() {
      return hydrateModel;
    },
    get inspectModel() {
      return inspectModel;
    },
    get createExportAudioCursors() {
      return createExportAudioCursors;
    },
    get exportHasAudio() {
      return exportHasAudio;
    },
    get encodeExportAudio() {
      return encodeExportAudio;
    },
    get exportVideo() {
      return exportVideo;
    },
    get exportStill() {
      return exportStill;
    },
    get exportStillFrame() {
      return exportStillFrame;
    },
    get applyTimelineSnapshot() {
      return applyTimelineSnapshot;
    },
    get applyTimelinePatch() {
      return applyTimelinePatch;
    },
    get invalidateTimelineRanges() {
      return invalidateTimelineRanges;
    },
    get applySceneSettingsPatch() {
      return applySceneSettingsPatch;
    },
    get resetProjectResources() {
      return resetProjectResources;
    },
    get handleMessage() {
      return handleMessage;
    },
    get scheduleStoppedPreview() {
      return scheduleStoppedPreview;
    },
    get drainMessages() {
      return drainMessages;
    },
    get runBackground() {
      return runBackground;
    },
    get enqueueMessage() {
      return enqueueMessage;
    },
    get OffscreenCanvas() {
      return OffscreenCanvas;
    },
    get VideoEncoder() {
      return VideoEncoder;
    },
    get VideoDecoder() {
      return VideoDecoder;
    },
    get EncodedVideoChunk() {
      return EncodedVideoChunk;
    },
    get createImageBitmap() {
      return bindWorkerImageBitmap(worker);
    },
    get performance() {
      return performance;
    },
  };
  const receive: NonNullable<DedicatedWorkerGlobalScope["onmessage"]> = (event: MessageEvent<EngineRequest>) => {
    if (event.data.type !== "init") return;
    channelPort = event.data.port;
    channelPort.onmessage = (channelEvent: MessageEvent<EngineRequest>) => enqueueMessage(channelEvent.data);
    channelPort.start();
    enqueueMessage(event.data);
  };
  let lifecycle: "created" | "started" | "disposed" = "created";
  return {
    start() {
      if (lifecycle === "disposed") throw new Error("Worker session has been disposed");
      if (lifecycle === "started") return;
      lifecycle = "started";
      denyExternalConnections();
      worker.onmessage = receive;
    },
    async dispose() {
      if (lifecycle === "disposed") return;
      lifecycle = "disposed";
      ramPreviewEnabled = false;
      await resetProjectResources(projectGeneration + 1);
      await graphics?.dispose();
      worker.clearTimeout(cacheStatusTimer);
      channelPort?.close();
      channelPort = null;
      canvas = null;
      worker.onmessage = null;
    },
  };
}
