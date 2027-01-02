import type {
  ExportSettings,
  SceneObjectSpec,
  PreviewView,
  CameraHandleKind,
  CameraHandleTransform,
  PreviewTextCaretLocation,
  PreviewPickResult,
  SceneSettings,
  SceneSettingsPatch,
  RendererStats,
  RenderClip,
  TimelinePatch,
  TimelineSnapshot,
  MediaFileSource,
  SourceIoProfile,
  SvgAssetSpec,
  MediaReadGraph,
} from "../domain/render-types";
import type { RendererPluginBundle, RendererPluginInfo } from "../plugins/plugin-types";
import type { FontVariationSettings } from "../fonts/font-variation";
export type * from "../domain/render-types";

export type EngineRequest = EngineRequestPayload & { generation?: number };

type EngineRequestPayload =
  | { type: "project-reset" }
  | { type: "export-write-ack"; sequence: number; error?: string }
  | {
      type: "export-media-register";
      assetId: string;
      kind: "video" | "audio" | "image" | "model";
      source: MediaFileSource;
      file: File;
      initFile?: File;
      svg?: SvgAssetSpec;
      hasAudio?: boolean;
    }
  | { type: "font-release"; fontIds: string[] }
  | {
      type: "init";
      canvas: OffscreenCanvas;
      port: MessagePort;
      width: number;
      height: number;
      dpr: number;
      previewCache?: { enabled: boolean; maxBytes: number };
      mediaBufferMaxBytes?: number;
    }
  | { type: "attach-canvas"; canvas: OffscreenCanvas; width: number; height: number; dpr: number }
  | { type: "resize"; width: number; height: number; dpr: number }
  | { type: "media-buffer-ready"; assetId: string }
  | { type: "render-intent"; revision: number }
  | {
      type: "render";
      sequence: number;
      revision?: number;
      requestedAt?: number;
      skippedFrames?: number;
      time: number;
      cache: boolean;
      mode: "realtime" | "playback";
      fps: number;
      previewView: PreviewView;
      focusClipId?: string;
      sceneSettingsPatch?: SceneSettingsPatch;
    }
  | { type: "timeline-sync"; snapshot: TimelineSnapshot }
  | { type: "timeline-patch"; patch: TimelinePatch }
  | { type: "inspect-media"; requestId: string; assetId: string; source: MediaFileSource; file: File; initFile?: File }
  | {
      type: "inspect-image";
      requestId: string;
      assetId: string;
      source: MediaFileSource;
      file: File;
      svg?: SvgAssetSpec;
    }
  | { type: "inspect-model"; requestId: string; assetId: string; source: MediaFileSource; file: File }
  | { type: "media-buffer-plan"; graph: MediaReadGraph }
  | {
      type: "media-buffer-load";
      assetId: string;
      kind: "video" | "audio" | "image" | "model";
      source: MediaFileSource;
      file: File;
      initFile?: File;
      svg?: SvgAssetSpec;
    }
  | { type: "release-media"; assetId: string }
  | { type: "decode-audio-preview"; requestId: string; assetId: string; startTime: number; endTime: number }
  | {
      type: "media-thumbnail";
      requestId: string;
      assetId: string;
      time: number;
      timeline?: { width: number; height: number };
    }
  | { type: "cancel-request"; requestId: string }
  | { type: "geometry-upsert"; object: SceneObjectSpec }
  | { type: "geometry-remove"; id: string }
  | { type: "font-register"; fontId: string; buffer: ArrayBuffer }
  | { type: "font-variation-register"; fontId: string; sourceFontId: string; variations: FontVariationSettings }
  | { type: "inspector-camera"; operation: "orbit" | "pan" | "walk" | "dolly"; deltaX: number; deltaY: number }
  | { type: "transform-handles"; clipId?: string }
  | { type: "text-caret"; clipId?: string; offset: number; visible: boolean }
  | { type: "camera-handles"; visible: boolean }
  | {
      type: "camera-handle-drag";
      requestId: string;
      phase: "start";
      handle: CameraHandleKind;
      ndcX: number;
      ndcY: number;
    }
  | { type: "camera-handle-drag"; requestId: string; phase: "move" | "end"; ndcX: number; ndcY: number }
  | { type: "pick"; requestId: string; ndcX: number; ndcY: number }
  | { type: "plugin-load"; requestId: string; plugin: RendererPluginBundle }
  | { type: "plugin-unload"; pluginId: string }
  | {
      type: "export";
      requestId: string;
      settings: ExportSettings;
      duration: number;
      clips: RenderClip[];
      sceneSettings: SceneSettings;
      audioChannels: "stereo" | "mono";
    }
  | { type: "export-cancel"; requestId: string }
  | {
      type: "export-still";
      requestId: string;
      width: number;
      height: number;
      time: number;
      clips: RenderClip[];
      sceneSettings: SceneSettings;
    }
  | { type: "preview-cache-settings"; enabled: boolean; maxBytes: number }
  | { type: "clear-cache" };

export type EngineResponse = EngineResponsePayload & { generation?: number };

type EngineResponsePayload =
  | {
      type: "ready";
      backend: "webgpu";
      mediaBunnyReady: boolean;
      cameraProjection: "orthographic" | "perspective";
    }
  | {
      type: "media-info";
      requestId: string;
      duration: number;
      width?: number;
      height?: number;
      codec?: string;
      animationNames?: string[];
      boneNames?: string[];
      hasAudio?: boolean;
      sourceProfile?: SourceIoProfile;
    }
  | {
      type: "audio-preview-data";
      requestId: string;
      chunks: Array<{ timestamp: number; duration: number; sampleRate: number; channels: ArrayBuffer[] }>;
    }
  | { type: "media-thumbnail"; requestId: string; bitmap?: ImageBitmap; frame?: VideoFrame; peaks?: number[] }
  | {
      type: "export-write";
      requestId: string;
      sequence: number;
      target: "media" | "init";
      data: Uint8Array<ArrayBuffer>;
      position: number;
    }
  | { type: "export-progress"; requestId: string; progress: number }
  | { type: "export-complete"; requestId: string; buffer: ArrayBuffer; mimeType: string; initBuffer?: ArrayBuffer }
  | { type: "export-canceled"; requestId: string }
  | { type: "geometry-ready"; id: string }
  | { type: "scene-object-count"; count: number }
  | { type: "image-object-count"; count: number }
  | { type: "font-ready"; fontId: string }
  | { type: "video-frame-ready"; clipId: string; timestamp: number }
  | ({ type: "pick-result"; requestId: string } & PreviewPickResult)
  | ({ type: "text-caret-position" } & PreviewTextCaretLocation)
  | { type: "camera-handle-drag-result"; requestId: string; transform?: CameraHandleTransform }
  | { type: "plugin-state"; plugin: RendererPluginInfo; requestId?: string }
  | { type: "cache"; usedBytes: number; maxBytes: number; entries: number }
  | {
      type: "media-buffer-state";
      totalEstimatedBytes?: number;
      totalBudgetBytes?: number;
      renderTargetBytes?: number;
      cpuBytes?: number;
      gpuBytes?: number;
      sourceBytes?: number;
      overBudgetBytes?: number;
      usedBytes: number;
      maxBytes: number;
      instanceCount: number;
      residentAssetIds: string[];
      requestedAssetIds: string[];
      skippedAssetIds: string[];
    }
  | {
      type: "render-complete";
      sequence: number;
      previewSource?: "realtime" | "cache";
      rendererStats?: RendererStats;
      videoFramesReady?: number;
    }
  | { type: "error"; message: string; requestId?: string; engineUnavailable?: boolean };
