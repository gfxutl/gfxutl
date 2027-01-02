import type {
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
import type { ExportAudioCursor, processExportAudio, advanceExportAudioCursor } from "./export-audio-dsp";
import type { evaluateClipsAtTime, evaluateClipAtTime, evaluateSceneSettingsAtTime } from "./timeline-evaluation";
import type { playbackSpeed, clipSourceTime } from "../domain/clip-source-time";
import type * as THREE from "three/webgpu";
import type {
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
import type { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import type { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import type { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import type {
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
  VideoSample,
  VideoSampleSink,
  WebMOutputFormat,
} from "mediabunny";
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
import type { ExportWriteBridge } from "./export-write-bridge";
import type { MEDIA_READ_CACHE_BYTES } from "./resource-memory";
import type { collectExportAssetIds } from "../domain/export-resources";
import type { decodeRasterImage, fitImageSize } from "./image-resolution";
import type { OwnedResources } from "./owned-resources";
import type { DecodedPreviewQueue } from "./decoded-preview-queue";
import type { GpuFrameRetirement, submittedGpuWork } from "./gpu-frame-retirement";
import type { AdaptivePreviewQuality, PreviewPerformance, PreviewFrameTiming } from "./preview-performance";
import type { RamPreviewCache } from "./ram-preview-cache";
import type {
  createRenderPipeline,
  renderPipelineSettingsSignature,
  shadowTypeFrom,
  ThreeRendererCore,
  toneMappingFrom,
} from "./three-renderer-core";
import type { ThreeSceneCore } from "./three-scene-core";
import type { registerLocalFont, registerLocalFontVariation, releaseLocalFonts } from "./three-geometry-factory";
import type { MediaBuffer } from "./media-buffer";
import type { RendererPluginRuntime } from "./renderer-plugin-runtime";
import type { ThreeCameraHandles } from "./three-camera-handles";
import type { ThreeTransformHandles } from "./three-transform-handles";
import type { combineSvgMeshParts } from "./svg-painter-order";
import type { matchPreviewLayerMask } from "./editor-layers";
import type { createFilterRegionNodeCache } from "./filter-region-nodes";
import type { isNeutralClipEffect, isNeutralColorGrading } from "./effect-optimization";
import type { clipTransitionGain } from "../domain/sequencer-state";
import type { AsyncMessageLane } from "./async-message-lane";
import type { accumulateAudioWaveformPeaks, audioWaveformPeakCount } from "../domain/audio-waveform";
import type { croppedPlaneGeometry } from "../protocol/preview-crop";
import type { applyClipEffectNodes, clipEffectChangesAlpha, setEffectResolutionLimit } from "./clip-effect-nodes";
import type { applyClipMaskNodes } from "./clip-mask-nodes";
import type { resolveVisualOpacity, updateVisualOpacityControl } from "./visual-opacity";
import type { SequentialSampleCursor } from "./sequential-sample-cursor";
import type { enableExternalVideoTextures } from "./external-video-textures";
import type * as WebGpuThree from "../rendering/three-library";
import type { PresentedPreviewFrame } from "./presented-preview-frame";
import type { previewTextBounds } from "./preview-text-bounds";
import type { ThreeTextCaret } from "./three-text-caret";
import type { previewTextCaretOffset } from "./preview-text-caret";
import type {
  EffectColorBindings,
  isShaderEffect,
  maskStructure,
  shaderEffectStructure,
} from "./effect-color-bindings";
export type AssetPublication = (publish: () => void) => void;
export interface WorkerContext {
  VideoFrame: typeof globalThis.VideoFrame;
  ImageData: typeof globalThis.ImageData;
  worker: DedicatedWorkerGlobalScope;
  canceledExports: Set<string>;
  exportMediaFiles: Map<
    string,
    {
      type: "export-media-register";
      assetId: string;
      kind: "video" | "audio" | "image" | "model";
      source: MediaFileSource;
      file: File;
      initFile?: File;
      svg?: SvgAssetSpec;
      hasAudio?: boolean;
    } & {
      generation?: number;
    }
  >;
  exportWriteBridge: ExportWriteBridge | undefined;
  exportAssetSignature: string;
  fullResolutionImages: boolean;
  exclusiveMediaOperation: boolean;
  exportVideoTime: number;
  channelPort: MessagePort | null;
  projectGeneration: number;
  requestedGeneration: number;
  backgroundOperations: Set<Promise<void>>;
  cache: RamPreviewCache<PreviewAccessUnit>;
  previewContentRevision: number;
  encoderSession: number;
  previewEncodeSequence: number;
  encoderSize: string;
  previewEncodeTickets: Map<
    number,
    {
      key: string;
      revision: number;
      timestamp: number;
      fps: number;
    }
  >;
  decodedPreviewQueue: DecodedPreviewQueue<VideoFrame>;
  ramPreviewEnabled: boolean;
  requestedPreviewMaxBytes: number;
  WORKER_MEMORY_BUDGET: number;
  memoryPreviewScale: number;
  canvas: OffscreenCanvas | null;
  graphics: ThreeRendererCore | null;
  sceneCore: ThreeSceneCore | null;
  transformHandles: ThreeTransformHandles | null;
  cameraHandles: ThreeCameraHandles | null;
  timelineParkingRoot: THREE.Group | null;
  transformHandleClipId: string | undefined;
  cameraHandlesVisible: boolean;
  width: number;
  height: number;
  dpr: number;
  encoder: VideoEncoder | null;
  recoveringGraphics: boolean;
  previewFps: number;
  lastTimelineTime: number;
  previewFocusClipId: string | undefined;
  previewView: PreviewView;
  lastRendererStatsAt: number;
  playbackActive: boolean;
  previewRenderRevision: number;
  appliedPreviewRenderRevision: number;
  cacheStatusTimer: number;
  lastCacheStatus: string;
  lastMediaBufferStatus: string;
  sceneSettings: SceneSettings;
  mediaRuntimes: Map<string, MediaRuntime>;
  thumbnailMediaRuntimes: Map<string, MediaRuntime>;
  waveformMediaRuntimes: Map<string, MediaRuntime>;
  imageRuntimes: Map<string, ImageRuntime>;
  modelRuntimes: Map<string, ModelRuntime>;
  videoSurfaces: Map<string, VideoSurface>;
  imageSurfaces: Map<string, ImageSurface>;
  modelSurfaces: Map<string, ModelSurface>;
  particleSurfaces: Map<string, ParticleSurface>;
  TIMELINE_THUMBNAIL_WEBP_QUALITY: number;
  TIMELINE_THUMBNAIL_CACHE_MAX_BYTES: number;
  timelineThumbnailCache: Map<
    string,
    {
      assetId: string;
      blob: Blob;
    }
  >;
  timelineThumbnailAssetRevisions: Map<string, number>;
  canceledThumbnailRequests: Set<string>;
  audioWaveformCache: Map<string, number[]>;
  timelineThumbnailCacheBytes: number;
  timelineRoots: Map<string, THREE.Object3D<THREE.Object3DEventMap>>;
  textCaret: ThreeTextCaret;
  textCaretState:
    | {
        clipId?: string;
        offset: number;
        visible: boolean;
      }
    | undefined;
  lastTextCaretLocation:
    | Extract<
        EngineResponse,
        {
          type: "text-caret-position";
        }
      >
    | undefined;
  previewRaycaster: THREE.Raycaster;
  previewPointer: THREE.Vector2;
  activePickRoots: THREE.Object3D[];
  previewPickRoots: THREE.Object3D[];
  activeHierarchyIds: Set<string>;
  modelTintScratch: THREE.Color;
  modelEffectColorScratch: THREE.Color;
  reportedVideoClips: Set<string>;
  sceneClipSignatures: Map<string, SceneObjectSpec>;
  sceneClipStructuralSignatures: Map<string, string>;
  sceneObjectSignatureCache: WeakMap<object, string>;
  renderTimeline: Map<string, RenderClip>;
  renderTimelineArray: RenderClip[];
  renderTimelineArrayDirty: boolean;
  timelineRevision: number;
  standaloneObjects: Map<string, SceneObjectSpec>;
  bufferedAssets: Map<
    string,
    {
      kind: "media" | "image" | "model";
      source: MediaFileSource;
      svg?: SvgAssetSpec;
    }
  >;
  mediaBuffer: MediaBuffer;
  reportedSceneObjectCount: number;
  reportedImageObjectCount: number;
  activeSceneObjectCount: number;
  activeModelObjectCount: number;
  activeParticleObjectCount: number;
  cachedPreviewSurface: CachedPreviewSurface | null;
  presentedPreviewFrame: PresentedPreviewFrame<VideoFrame>;
  cachedPreviewScene: THREE.Scene<THREE.Object3DEventMap>;
  cachedPreviewCamera: THREE.OrthographicCamera;
  deferredPreviewFrames: VideoFrame[];
  frameRetirement: GpuFrameRetirement<VideoFrame>;
  previewPerformance: PreviewPerformance;
  adaptivePreviewQuality: AdaptivePreviewQuality;
  frameTiming: PreviewFrameTiming | undefined;
  latestGpuMs: number | undefined;
  gpuTimingPending: boolean;
  lastGpuTimingAt: number;
  frameTimingLastSubmitMs: number;
  lastPreviewCaptureMs: number;
  previewDecoder: VideoDecoder | null;
  previewDecoderSize: string;
  pendingPreviewDecode: ((frame: VideoFrame | null) => void) | null;
  previewDecodeFlushTimer: number;
  pluginRuntime: RendererPluginRuntime;
  bonePoseEuler: THREE.Euler;
  bonePoseQuaternion: THREE.Quaternion;
  bonePoseVector: THREE.Vector3;
  reusableRenderFrameIndex: RenderFrameIndex;
  publishAssetNow: AssetPublication;
  pendingAssetPublications: Map<string, () => void>;
  assetPreparationLane: AsyncMessageLane<{
    assetId: string;
    generation: number;
  }>;
  stoppedPreviewScheduled: boolean;
  messageQueue: EngineRequest[];
  drainingMessages: boolean;
  activeQueuedMessage: EngineRequest | undefined;
  timelineThumbnailLane: AsyncMessageLane<
    {
      type: "media-thumbnail";
      requestId: string;
      assetId: string;
      time: number;
      timeline?: {
        width: number;
        height: number;
      };
    } & {
      generation?: number;
    }
  >;
  audioWaveformLane: AsyncMessageLane<
    {
      type: "media-thumbnail";
      requestId: string;
      assetId: string;
      time: number;
      timeline?: {
        width: number;
        height: number;
      };
    } & {
      generation?: number;
    }
  >;
  createExportTarget: (requestId: string, target: "media" | "init") => StreamTarget;
  prepareExportAssets: (clips: RenderClip[], settings: SceneSettings, time: number) => Promise<void>;
  exportAudioSamples: (assetId: string, start: number, end: number) => AsyncGenerator<AudioSample, void, unknown>;
  denyExternalConnections: () => void;
  createMediaInput: (source: {
    mediaSource: import("mediabunny").BlobSource;
    initMediaSource?: import("mediabunny").BlobSource;
  }) => {
    input: Input<BlobSource>;
    initInput: Input<BlobSource> | undefined;
  };
  disposeMediaRuntime: (runtime: MediaRuntime) => void;
  syncTextCaret: () => void;
  closeVideoFrames: (frames: VideoFrame[]) => void;
  deferPreviewFrameRelease: (frames: VideoFrame[]) => void;
  completePreviewPresentation: (retiredFrames: VideoFrame[]) => void;
  resolveImageTexture: (
    assetId: string,
    usage: "color" | "data" | "normal" | "background" | "environment",
  ) => THREE.Texture<unknown, THREE.TextureEventMap> | undefined;
  previewFrameKey: (time: number, fps?: number) => string;
  invalidatePreviewCache: () => void;
  send: (message: EngineResponse, transfer?: Transferable[]) => void;
  flushCacheStatus: () => void;
  rebalanceMemory: (state?: import("./media-buffer").MediaBufferState) => {
    totalEstimatedBytes: number;
    totalBudgetBytes: number;
    renderTargetBytes: number;
  };
  cacheStatus: (immediate?: boolean) => void;
  initialize: (
    message: Extract<
      EngineRequest,
      {
        type: "init";
      }
    >,
  ) => Promise<void>;
  replaceCanvas: (nextCanvas: OffscreenCanvas, nextWidth: number, nextHeight: number, nextDpr: number) => Promise<void>;
  recoverRenderer: () => Promise<void>;
  setupEncoder: () => void;
  encodePreviewFrame: (source: VideoFrame, time: number, fps: number) => boolean;
  ensureCachedPreviewSurface: () => CachedPreviewSurface;
  decodeCachedFrame: (unit: PreviewAccessUnit) => Promise<VideoFrame | null>;
  resetPreviewDecoder: () => void;
  renderCachedPreview: (time: number, fps: number, isCurrent?: () => boolean) => Promise<boolean>;
  removeVideoSurface: (id: string) => void;
  disposeVideoSurface: (id: string, surface: VideoSurface) => void;
  fittedPlaneSize: (aspect: number) => {
    width: number;
    height: number;
  };
  visualEffectSignature: (clip: RenderClip) => string;
  applyColorGrading: (input: any, grading: RenderClip["colorGrading"], bindings: EffectColorBindings) => any;
  createVisualMaterial: (texture: THREE.Texture, clip: RenderClip) => THREE.MeshBasicNodeMaterial;
  meshDeformedPosition: (
    effects: readonly ClipEffect[],
    filterMasks?: {
      fragment(region: import("../domain/render-types").FilterRegion): any;
      vertex(region: import("../domain/render-types").FilterRegion): any;
    },
    bindings?: EffectColorBindings,
  ) => any;
  needsDenseVisualGeometry: (clip: RenderClip) => boolean;
  createVisualPlaneGeometry: (
    width: number,
    height: number,
    clip: RenderClip,
    offsetX?: number,
    offsetY?: number,
  ) => THREE.PlaneGeometry;
  refreshVisualMaterial: (surface: VideoSurface | ImageSurface, clip: RenderClip) => void;
  ensureVideoSurface: (clip: RenderClip, aspect: number) => VideoSurface;
  applyVisualTransform: (mesh: THREE.Object3D, material: THREE.Material, clip: RenderClip) => void;
  applyTextureCrop: (
    surface: VideoSurface | ImageSurface,
    clip: RenderClip,
    sourceWidth: number,
    sourceHeight: number,
  ) => void;
  decodeVideoSurfaceSample: (
    surface: VideoSurface,
    runtime: MediaRuntime,
    requestedTime: number,
    sequential: boolean,
  ) => Promise<VideoSample | null>;
  closeVideoSampleCursors: () => void;
  updateVideoSurfaces: (
    time: number,
    frame: RenderFrameIndex,
    mode?: "seek" | "playback" | "export",
    isCurrent?: () => boolean,
  ) => Promise<{
    retiredFrames: VideoFrame[];
    readyClipIds: {
      clipId: string;
      timestamp: number;
    }[];
    samplesToClose: (VideoSample | null)[];
  }>;
  removeImageSurface: (id: string) => void;
  disposeImageSurface: (id: string, surface: ImageSurface) => void;
  ensureImageSurface: (clip: RenderClip, runtime: ImageRuntime) => ImageSurface;
  updateImageSurfaces: (frame: RenderFrameIndex) => boolean;
  removeModelSurface: (id: string) => void;
  disposeModelSurface: (id: string, surface: ModelSurface) => void;
  ensureModelSurface: (clip: RenderClip, runtime: ModelRuntime) => ModelSurface;
  applyModelTransform: (surface: ModelSurface, clip: RenderClip) => void;
  applyModelColorGrading: (color: THREE.Color, grading: RenderClip["colorGrading"]) => void;
  applyColorContrast: (color: THREE.Color, amount: number) => void;
  applyColorSaturation: (color: THREE.Color, amount: number) => void;
  applyColorGamma: (color: THREE.Color, gamma: number) => void;
  applyModelMeshDeformation: (surface: ModelSurface, effects: readonly ClipEffect[]) => void;
  updateModelSurfaces: (time: number, frame: RenderFrameIndex) => void;
  modelAnimationLayers: (
    clip: RenderClip,
    runtime: ModelRuntime,
  ) => import("../domain/render-types").ModelAnimationLayerSpec[];
  evaluateModelAnimation: (surface: ModelSurface, clip: RenderClip, runtime: ModelRuntime, time: number) => void;
  modelAnimationLayerTime: (time: number, duration: number, loop: "once" | "repeat" | "pingpong") => number;
  applyModelBonePoses: (surface: ModelSurface, clip: RenderClip) => void;
  modelBonePath: (bone: THREE.Bone, root: THREE.Object3D) => string;
  collectModelBoneNames: (root: THREE.Object3D) => string[];
  parkTimelineRoot: (root: THREE.Object3D) => void;
  canParentObject: (object: THREE.Object3D, parent: THREE.Object3D) => boolean;
  removeParticleSurface: (id: string) => void;
  ensureParticleSurface: (clip: RenderClip) => ParticleSurface;
  updateParticleSurfaces: (time: number, frame: RenderFrameIndex, renderer?: THREE.WebGPURenderer | undefined) => void;
  updateTimelineSceneObjects: (frame: RenderFrameIndex) => Promise<boolean>;
  sceneObjectStructuralSignature: (object: SceneObjectSpec) => string;
  reportActiveSceneObjectCount: () => void;
  clipPickResult: (clipId: string) => PreviewPickResult;
  pickSceneObject: (ndcX: number, ndcY: number) => PreviewPickResult;
  cameraHandleKind: (hitObject: THREE.Object3D) => CameraHandleKind | undefined;
  comparePickIntersections: (a: THREE.Intersection, b: THREE.Intersection) => number;
  unregisterTimelineRoot: (root: THREE.Object3D) => void;
  applyTimelineHierarchy: (clips: RenderClip[]) => void;
  worldVisible: (object: THREE.Object3D) => boolean;
  applyExportFrameSettings: (
    renderer: THREE.WebGPURenderer,
    camera: THREE.OrthographicCamera | THREE.PerspectiveCamera,
    settings: SceneSettings,
    width: number,
    height: number,
  ) => void;
  createRenderFrameIndex: (clips: RenderClip[], time: number, focusClipId?: string) => RenderFrameIndex;
  currentRenderTimeline: () => RenderClip[];
  preloadTimelineObjects: () => Promise<void>;
  renderRealtime: (
    time: number,
    capturePreview: boolean,
    clips?: RenderClip[],
    focusClipId?: string,
    isCurrent?: () => boolean,
  ) => Promise<{
    frameMs: number;
    videoFramesReady: number;
  }>;
  render: (
    time: number,
    shouldCache: boolean,
    mode: "realtime" | "playback",
    fps: number,
    focusClipId?: string | undefined,
    revision?: number,
  ) => Promise<
    | {
        previewSource: "cache";
      }
    | {
        previewSource: "realtime";
        videoFramesReady?: number | undefined;
      }
    | undefined
  >;
  detachAssetInstances: (assetId: string) => void;
  sendMediaBufferState: (state?: import("./media-buffer").MediaBufferState) => void;
  reconcileMediaBuffer: () => void;
  flushAssetPublications: () => void;
  hydrateBufferedAsset: (assetId: string, publish?: AssetPublication) => Promise<void>;
  loadRequestedMediaBufferAsset: (
    message: Extract<
      EngineRequest,
      {
        type: "media-buffer-load";
      }
    >,
  ) => Promise<void>;
  hydrateMedia: (
    assetId: string,
    publish?: AssetPublication,
  ) => Promise<{
    duration: number;
    width: number | undefined;
    height: number | undefined;
    codec: string | undefined;
    hasAudio: boolean;
    sourceProfile: import("../domain/render-types").SourceIoProfile;
  }>;
  getThumbnailMediaRuntime: (assetId: string) => Promise<MediaRuntime>;
  getWaveformMediaRuntime: (assetId: string) => Promise<MediaRuntime>;
  inspectMedia: (
    message: Extract<
      EngineRequest,
      {
        type: "inspect-media";
      }
    >,
  ) => Promise<void>;
  releaseMedia: (assetId: string) => void;
  decodeAudioPreview: (
    message: Extract<
      EngineRequest,
      {
        type: "decode-audio-preview";
      }
    >,
  ) => Promise<void>;
  createMediaThumbnail: (
    message: Extract<
      EngineRequest,
      {
        type: "media-thumbnail";
      }
    >,
  ) => Promise<void>;
  getTimelineThumbnailBlob: (
    assetId: string,
    requestedTime: number,
    requestedWidth: number,
    requestedHeight: number,
    dedicatedVideoRuntime?: boolean,
    requestId?: string,
  ) => Promise<Blob>;
  assertThumbnailRequestActive: (requestId: string) => void;
  sendThumbnailBitmap: (requestId: string, bitmap: ImageBitmap) => void;
  encodeTimelineThumbnail: (
    image: ImageBitmap | undefined,
    runtime: MediaRuntime | undefined,
    time: number,
    width: number,
    height: number,
    requestId?: string,
  ) => Promise<Blob>;
  trimTimelineThumbnailCache: () => void;
  evictTimelineThumbnails: (assetId: string) => void;
  createHdrPreviewBitmap: (texture: THREE.DataTexture) => Promise<ImageBitmap>;
  linearHdrToByte: (value: number) => number;
  hydrateImage: (
    assetId: string,
    publish?: AssetPublication,
  ) => Promise<{
    duration: number;
    width: number;
    height: number;
    codec: string;
    sourceProfile: import("../domain/render-types").SourceIoProfile;
  }>;
  inspectImage: (
    message: Extract<
      EngineRequest,
      {
        type: "inspect-image";
      }
    >,
  ) => Promise<void>;
  hydrateSvgImage: (
    assetId: string,
    svg: SvgAssetSpec,
    publish?: AssetPublication,
  ) => Promise<{
    duration: number;
    width: number;
    height: number;
    codec: string;
    sourceProfile: import("../domain/render-types").SourceIoProfile;
  }>;
  disposeModelRuntime: (runtime: ModelRuntime) => void;
  hydrateModel: (
    assetId: string,
    publish?: AssetPublication,
  ) => Promise<{
    duration: number;
    codec: string;
    animationNames: string[];
    boneNames: string[];
    sourceProfile: import("../domain/render-types").SourceIoProfile;
  }>;
  inspectModel: (
    message: Extract<
      EngineRequest,
      {
        type: "inspect-model";
      }
    >,
  ) => Promise<void>;
  createExportAudioCursors: (
    message: Extract<
      EngineRequest,
      {
        type: "export";
      }
    >,
    duration: number,
  ) => Promise<ExportAudioCursor[]>;
  exportHasAudio: (
    message: Extract<
      EngineRequest,
      {
        type: "export";
      }
    >,
    duration: number,
  ) => boolean;
  encodeExportAudio: (
    source: AudioSampleSource,
    message: Extract<
      EngineRequest,
      {
        type: "export";
      }
    >,
    duration: number,
  ) => Promise<void>;
  exportVideo: (
    message: Extract<
      EngineRequest,
      {
        type: "export";
      }
    >,
  ) => Promise<void>;
  exportStill: (
    message: Extract<
      EngineRequest,
      {
        type: "export-still";
      }
    >,
  ) => Promise<void>;
  exportStillFrame: (
    message: Extract<
      EngineRequest,
      {
        type: "export-still";
      }
    >,
  ) => Promise<void>;
  applyTimelineSnapshot: (snapshot: TimelineSnapshot) => void;
  applyTimelinePatch: (patch: TimelinePatch) => void;
  invalidateTimelineRanges: (
    ranges: Array<{
      start: number;
      end: number;
    }>,
  ) => void;
  applySceneSettingsPatch: (
    patch: NonNullable<
      Extract<
        EngineRequest,
        {
          type: "render";
        }
      >["sceneSettingsPatch"]
    >,
  ) => void;
  resetProjectResources: (generation: number) => Promise<void>;
  handleMessage: (message: EngineRequest) => Promise<void>;
  scheduleStoppedPreview: () => void;
  drainMessages: () => Promise<void>;
  runBackground: (message: EngineRequest) => Promise<void>;
  enqueueMessage: (message: EngineRequest) => void;
  processExportAudio: typeof processExportAudio;
  advanceExportAudioCursor: typeof advanceExportAudioCursor;
  evaluateClipsAtTime: typeof evaluateClipsAtTime;
  evaluateClipAtTime: typeof evaluateClipAtTime;
  evaluateSceneSettingsAtTime: typeof evaluateSceneSettingsAtTime;
  playbackSpeed: typeof playbackSpeed;
  clipSourceTime: typeof clipSourceTime;
  THREE: typeof WebGpuThree;
  abs: typeof abs;
  cos: typeof cos;
  distance: typeof distance;
  float: typeof float;
  Fn: typeof Fn;
  hue: typeof hue;
  instanceIndex: typeof instanceIndex;
  length: typeof length;
  luminance: typeof luminance;
  max: typeof max;
  min: typeof min;
  positionLocal: typeof positionLocal;
  pow: typeof pow;
  saturation: typeof saturation;
  sin: typeof sin;
  smoothstep: typeof smoothstep;
  storage: typeof storage;
  textureNode: typeof textureNode;
  textureSize: typeof textureSize;
  uniform: typeof uniform;
  uv: typeof uv;
  vec2: typeof vec2;
  vec3: typeof vec3;
  vec4: typeof vec4;
  vertexIndex: typeof vertexIndex;
  GLTFLoader: typeof GLTFLoader;
  RGBELoader: typeof RGBELoader;
  EXRLoader: typeof EXRLoader;
  cloneSkinned: typeof cloneSkinned;
  ALL_FORMATS: typeof ALL_FORMATS;
  AudioSample: typeof AudioSample;
  AudioSampleSink: typeof AudioSampleSink;
  AudioSampleSource: typeof AudioSampleSource;
  BlobSource: typeof BlobSource;
  StreamTarget: typeof StreamTarget;
  CanvasSource: typeof CanvasSource;
  CmafOutputFormat: typeof CmafOutputFormat;
  Input: typeof Input;
  MovOutputFormat: typeof MovOutputFormat;
  Mp4OutputFormat: typeof Mp4OutputFormat;
  Output: typeof Output;
  Quality: typeof Quality;
  VideoSampleSink: typeof VideoSampleSink;
  WebMOutputFormat: typeof WebMOutputFormat;
  ExportWriteBridge: typeof ExportWriteBridge;
  MEDIA_READ_CACHE_BYTES: typeof MEDIA_READ_CACHE_BYTES;
  collectExportAssetIds: typeof collectExportAssetIds;
  decodeRasterImage: typeof decodeRasterImage;
  fitImageSize: typeof fitImageSize;
  OwnedResources: typeof OwnedResources;
  DecodedPreviewQueue: typeof DecodedPreviewQueue;
  GpuFrameRetirement: typeof GpuFrameRetirement;
  submittedGpuWork: typeof submittedGpuWork;
  AdaptivePreviewQuality: typeof AdaptivePreviewQuality;
  PreviewPerformance: typeof PreviewPerformance;
  RamPreviewCache: typeof RamPreviewCache;
  createRenderPipeline: typeof createRenderPipeline;
  renderPipelineSettingsSignature: typeof renderPipelineSettingsSignature;
  shadowTypeFrom: typeof shadowTypeFrom;
  ThreeRendererCore: typeof ThreeRendererCore;
  toneMappingFrom: typeof toneMappingFrom;
  ThreeSceneCore: typeof ThreeSceneCore;
  registerLocalFont: typeof registerLocalFont;
  registerLocalFontVariation: typeof registerLocalFontVariation;
  releaseLocalFonts: typeof releaseLocalFonts;
  MediaBuffer: typeof MediaBuffer;
  RendererPluginRuntime: typeof RendererPluginRuntime;
  ThreeCameraHandles: typeof ThreeCameraHandles;
  ThreeTransformHandles: typeof ThreeTransformHandles;
  combineSvgMeshParts: typeof combineSvgMeshParts;
  matchPreviewLayerMask: typeof matchPreviewLayerMask;
  createFilterRegionNodeCache: typeof createFilterRegionNodeCache;
  isNeutralClipEffect: typeof isNeutralClipEffect;
  isNeutralColorGrading: typeof isNeutralColorGrading;
  clipTransitionGain: typeof clipTransitionGain;
  AsyncMessageLane: typeof AsyncMessageLane;
  accumulateAudioWaveformPeaks: typeof accumulateAudioWaveformPeaks;
  audioWaveformPeakCount: typeof audioWaveformPeakCount;
  croppedPlaneGeometry: typeof croppedPlaneGeometry;
  applyClipEffectNodes: typeof applyClipEffectNodes;
  clipEffectChangesAlpha: typeof clipEffectChangesAlpha;
  setEffectResolutionLimit: typeof setEffectResolutionLimit;
  applyClipMaskNodes: typeof applyClipMaskNodes;
  resolveVisualOpacity: typeof resolveVisualOpacity;
  updateVisualOpacityControl: typeof updateVisualOpacityControl;
  SequentialSampleCursor: typeof SequentialSampleCursor;
  enableExternalVideoTextures: typeof enableExternalVideoTextures;
  PresentedPreviewFrame: typeof PresentedPreviewFrame;
  previewTextBounds: typeof previewTextBounds;
  ThreeTextCaret: typeof ThreeTextCaret;
  previewTextCaretOffset: typeof previewTextCaretOffset;
  EffectColorBindings: typeof EffectColorBindings;
  isShaderEffect: typeof isShaderEffect;
  maskStructure: typeof maskStructure;
  shaderEffectStructure: typeof shaderEffectStructure;
  OffscreenCanvas: typeof globalThis.OffscreenCanvas;
  VideoEncoder: typeof globalThis.VideoEncoder;
  VideoDecoder: typeof globalThis.VideoDecoder;
  EncodedVideoChunk: typeof globalThis.EncodedVideoChunk;
  createImageBitmap: typeof globalThis.createImageBitmap;
  performance: typeof globalThis.performance;
}
