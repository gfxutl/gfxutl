import { retainRemoteFile } from "./s3-media-source";
import { createExportDestination, type ExportDestination } from "./export-destination";
import type {
  CameraHandleKind,
  CameraHandleTransform,
  EngineRequest,
  EngineResponse,
  ExportSettings,
  MediaFileSource,
  MediaReadGraph,
  PreviewPickResult,
  PreviewView,
  RenderClip,
  SceneObjectSpec,
  SceneSettings,
  SceneSettingsPatch,
  SvgAssetSpec,
  TimelinePatch,
  TimelineSnapshot,
} from "../protocol/engine-protocol";
import type { RendererPluginBundle, RendererPluginInfo } from "../plugins/plugin-types";
import type { FontVariationSettings } from "../fonts/font-variation";
import { collectExportAssetIds } from "../domain/export-resources";

type MediaInfo = Extract<EngineResponse, { type: "media-info" }>;
type ExportResult = { buffer: ArrayBuffer; mimeType: string; initBuffer?: ArrayBuffer; file?: Blob; initFile?: Blob };
type RegisteredMediaFile = {
  file: File;
  initFile?: File;
  kind: "video" | "audio" | "image" | "model";
  svg?: SvgAssetSpec;
  hasAudio?: boolean;
};
type ExportWorkerSession = { requestId: string; worker: Worker; port: MessagePort; cancel: () => void };
export type AudioPreviewChunk = { timestamp: number; duration: number; sampleRate: number; channels: ArrayBuffer[] };
export type MediaThumbnail = { bitmap?: ImageBitmap; frame?: VideoFrame; peaks?: number[] };

export class EngineClient {
  private generation = 0;
  private worker: Worker | null = null;
  private port: MessagePort | null = null;
  private outbox: Array<{ message: Exclude<EngineRequest, { type: "init" }>; transfer: Transferable[] }> = [];
  private pending = new Map<
    string,
    { resolve: (value: MediaInfo) => void; reject: (reason: Error) => void; timer: number }
  >();
  private pendingExports = new Map<
    string,
    { resolve: (value: ExportResult) => void; reject: (reason: Error) => void }
  >();
  private activeExportRequestId?: string;
  private activeExportSession?: ExportWorkerSession;
  private pendingAudio = new Map<
    string,
    { resolve: (value: AudioPreviewChunk[]) => void; reject: (reason: Error) => void }
  >();
  private pendingThumbnails = new Map<
    string,
    {
      resolve: (value: MediaThumbnail) => void;
      reject: (reason: Error) => void;
      timer: number;
      cleanupAbort?: () => void;
    }
  >();
  private pendingPicks = new Map<string, (result: PreviewPickResult) => void>();
  private pendingCameraHandleDrags = new Map<string, (transform?: CameraHandleTransform) => void>();
  private pendingPlugins = new Map<
    string,
    { resolve: (plugin: RendererPluginInfo) => void; reject: (reason: Error) => void }
  >();
  private pickInFlight = false;
  private pickQueue: Array<{
    ndcX: number;
    ndcY: number;
    coalescible: boolean;
    resolves: Array<(result: PreviewPickResult) => void>;
  }> = [];
  private renderSequence = 0;
  private renderRevision = 0;
  private lastRenderMode: "realtime" | "playback" | null = null;
  private skippedRenderFrames = 0;
  private lastRequestedPlaybackFrame = -1;
  private renderInFlight = false;
  private pendingRender: {
    revision: number;
    time: number;
    cache: boolean;
    mode: "realtime" | "playback";
    fps: number;
    requestedAt: number;
    sceneSettings: SceneSettings;
    previewView: PreviewView;
    focusClipId?: string;
  } | null = null;
  private pendingTimelinePatch: TimelinePatch | null = null;
  private lastSceneSettings: SceneSettings | null = null;
  private lastResize = "";
  private initialPreviewCache: { enabled: boolean; maxBytes: number } | undefined;
  private mediaFiles = new Map<string, RegisteredMediaFile>();
  private exportFontBuffers = new Map<string, ArrayBuffer>();
  private exportFontVariations = new Map<string, { sourceFontId: string; variations: FontVariationSettings }>();
  private exportPlugins = new Map<string, RendererPluginBundle>();
  private exportGeometries = new Map<string, SceneObjectSpec>();
  private mediaBufferLoads = new Set<string>();
  private requestedMediaAssets = new Set<string>();
  private mediaGraphRevision = 0;
  private mediaGraphSignature = "";
  private initializing = false;

  constructor(
    private workerFactory: () => Worker,
    private onMessage: (message: EngineResponse) => void,
  ) {}

  private ensureWorker() {
    if (this.worker) return this.worker;
    const worker = this.workerFactory();
    worker.onerror = (event) =>
      this.onMessage({ type: "error", message: event.message || "Workerの初期化に失敗しました" });
    this.worker = worker;
    return worker;
  }

  private receive = (event: MessageEvent<EngineResponse>) => {
    const message = event.data;
    if (message.generation !== undefined && message.generation !== this.generation) {
      if (message.type === "media-thumbnail") {
        message.bitmap?.close();
        message.frame?.close();
      }
      return;
    }
    if (message.type === "media-info") {
      const pending = this.pending.get(message.requestId);
      if (pending) window.clearTimeout(pending.timer);
      pending?.resolve(message);
      this.pending.delete(message.requestId);
    } else if (message.type === "export-complete") {
      this.pendingExports.get(message.requestId)?.resolve(message);
      this.pendingExports.delete(message.requestId);
      if (this.activeExportRequestId === message.requestId) this.activeExportRequestId = undefined;
    } else if (message.type === "export-canceled") {
      this.pendingExports.get(message.requestId)?.reject(new DOMException("Export canceled", "AbortError"));
      this.pendingExports.delete(message.requestId);
      if (this.activeExportRequestId === message.requestId) this.activeExportRequestId = undefined;
    } else if (message.type === "audio-preview-data") {
      this.pendingAudio.get(message.requestId)?.resolve(message.chunks);
      this.pendingAudio.delete(message.requestId);
    } else if (message.type === "media-thumbnail") {
      const pending = this.pendingThumbnails.get(message.requestId);
      if (pending) {
        window.clearTimeout(pending.timer);
        pending.cleanupAbort?.();
        pending.resolve(message);
      } else {
        message.bitmap?.close();
        message.frame?.close();
      }
      this.pendingThumbnails.delete(message.requestId);
    } else if (message.type === "pick-result") {
      this.pendingPicks.get(message.requestId)?.({
        clipId: message.clipId,
        handle: message.handle,
        camera: message.camera,
        cameraHandle: message.cameraHandle,
        textBounds: message.textBounds,
        textCaretOffset: message.textCaretOffset,
      });
      this.pendingPicks.delete(message.requestId);
    } else if (message.type === "camera-handle-drag-result") {
      this.pendingCameraHandleDrags.get(message.requestId)?.(message.transform);
      this.pendingCameraHandleDrags.delete(message.requestId);
    } else if (message.type === "plugin-state" && message.requestId) {
      this.pendingPlugins.get(message.requestId)?.resolve(message.plugin);
      this.pendingPlugins.delete(message.requestId);
    } else if (message.type === "render-complete") {
      this.renderInFlight = false;
      this.flushPendingRender();
    } else if (message.type === "media-buffer-state") {
      for (const assetId of message.residentAssetIds) this.mediaBufferLoads.delete(assetId);
      this.requestedMediaAssets = new Set(message.requestedAssetIds);
      for (const assetId of this.requestedMediaAssets) this.loadMediaBufferAsset(assetId);
    } else if (message.type === "error" && message.requestId) {
      const pendingMedia = this.pending.get(message.requestId);
      const pendingThumbnail = this.pendingThumbnails.get(message.requestId);
      if (pendingMedia) window.clearTimeout(pendingMedia.timer);
      if (pendingThumbnail) window.clearTimeout(pendingThumbnail.timer);
      pendingThumbnail?.cleanupAbort?.();
      this.pending.get(message.requestId)?.reject(new Error(message.message));
      this.pendingExports.get(message.requestId)?.reject(new Error(message.message));
      this.pendingAudio.get(message.requestId)?.reject(new Error(message.message));
      this.pendingThumbnails.get(message.requestId)?.reject(new Error(message.message));
      this.pendingPicks.get(message.requestId)?.({});
      this.pendingCameraHandleDrags.get(message.requestId)?.();
      this.pendingPlugins.get(message.requestId)?.reject(new Error(message.message));
      this.pending.delete(message.requestId);
      this.pendingExports.delete(message.requestId);
      this.pendingAudio.delete(message.requestId);
      this.pendingThumbnails.delete(message.requestId);
      this.pendingPicks.delete(message.requestId);
      this.pendingCameraHandleDrags.delete(message.requestId);
      this.pendingPlugins.delete(message.requestId);
      if (this.activeExportRequestId === message.requestId) this.activeExportRequestId = undefined;
    }
    this.onMessage(message);
  };

  private post(message: Exclude<EngineRequest, { type: "init" }>, transfer: Transferable[] = []) {
    message = { ...message, generation: this.generation };
    if (!this.port) {
      this.outbox.push({ message, transfer });
      return;
    }
    this.port.postMessage(message, transfer);
  }

  resetProject() {
    this.generation++;
    this.cancelExport();
    const error = new DOMException("Project changed", "AbortError");
    for (const pending of this.pending.values()) {
      window.clearTimeout(pending.timer);
      pending.reject(error);
    }
    for (const pending of this.pendingThumbnails.values()) {
      window.clearTimeout(pending.timer);
      pending.cleanupAbort?.();
      pending.reject(error);
    }
    for (const pending of this.pendingAudio.values()) pending.reject(error);
    for (const pending of this.pendingExports.values()) pending.reject(error);
    for (const pending of this.pendingPlugins.values()) pending.reject(error);
    for (const item of this.pickQueue.splice(0)) for (const resolve of item.resolves) resolve({});
    for (const resolve of this.pendingPicks.values()) resolve({});
    for (const resolve of this.pendingCameraHandleDrags.values()) resolve(undefined);
    this.pending.clear();
    this.pendingThumbnails.clear();
    this.pendingAudio.clear();
    this.pendingExports.clear();
    this.pendingPlugins.clear();
    this.pendingPicks.clear();
    this.pendingCameraHandleDrags.clear();
    this.pickInFlight = false;
    this.renderInFlight = false;
    this.renderRevision = 0;
    this.lastRenderMode = null;
    this.skippedRenderFrames = 0;
    this.lastRequestedPlaybackFrame = -1;
    this.pendingRender = null;
    this.pendingTimelinePatch = null;
    this.lastSceneSettings = null;
    this.mediaGraphRevision = 0;
    this.mediaGraphSignature = "";
    this.mediaFiles.clear();
    this.mediaBufferLoads.clear();
    this.requestedMediaAssets.clear();
    this.exportFontBuffers.clear();
    this.exportFontVariations.clear();
    this.exportPlugins.clear();
    this.exportGeometries.clear();
    this.outbox.length = 0;
    this.post({ type: "project-reset" });
  }

  dispose() {
    this.resetProject();
    this.port?.close();
    this.worker?.terminate();
    this.port = null;
    this.worker = null;
    this.outbox.length = 0;
    this.initializing = false;
  }

  releaseFonts(fontIds: string[]) {
    for (const id of fontIds) {
      this.exportFontBuffers.delete(id);
      this.exportFontVariations.delete(id);
    }
    if (fontIds.length) this.post({ type: "font-release", fontIds });
  }

  init(canvas: OffscreenCanvas, width: number, height: number, dpr: number) {
    if (this.port) {
      this.attachCanvas(canvas, width, height, dpr);
      return;
    }
    if (this.initializing) return;
    this.initializing = true;
    void this.initialize(canvas, width, height, dpr);
  }

  private async initialize(canvas: OffscreenCanvas, width: number, height: number, dpr: number) {
    try {
      const worker = this.ensureWorker();
      const channel = new MessageChannel();
      this.port = channel.port1;
      this.port.onmessage = this.receive;
      this.port.start();
      const message: Extract<EngineRequest, { type: "init" }> = {
        type: "init",
        canvas,
        port: channel.port2,
        width,
        height,
        dpr,
        ...(this.initialPreviewCache ? { previewCache: this.initialPreviewCache } : {}),
      };
      worker.postMessage(message, [canvas, channel.port2]);
      this.lastResize = `${width}:${height}:${dpr}`;
      for (const queued of this.outbox.splice(0)) this.port.postMessage(queued.message, queued.transfer);
    } catch (error) {
      this.onMessage({
        type: "error",
        message: error instanceof Error ? error.message : "レンダラーを初期化できませんでした",
      });
    } finally {
      this.initializing = false;
    }
  }

  attachCanvas(canvas: OffscreenCanvas, width: number, height: number, dpr: number) {
    this.lastResize = `${width}:${height}:${dpr}`;
    this.post({ type: "attach-canvas", canvas, width, height, dpr }, [canvas]);
  }

  resize(width: number, height: number, dpr: number) {
    const signature = `${width}:${height}:${dpr}`;
    if (signature === this.lastResize) return;
    this.lastResize = signature;
    this.post({ type: "resize", width, height, dpr });
  }
  syncTimeline(snapshot: TimelineSnapshot) {
    this.pendingTimelinePatch = null;
    this.post({ type: "timeline-sync", snapshot });
  }
  patchTimeline(patch: TimelinePatch) {
    this.pendingTimelinePatch = mergeTimelinePatches(this.pendingTimelinePatch, patch);
    if (!this.renderInFlight) this.flushPendingTimeline();
  }
  render(
    time: number,
    cache: boolean,
    mode: "realtime" | "playback",
    fps: number,
    sceneSettings: SceneSettings,
    previewView: PreviewView,
    focusClipId?: string,
  ) {
    // Keep at most one GPU/decode operation in flight. During a slow frame the
    // newest playhead position supersedes every intermediate request.
    // Notify the worker immediately: a newer seek must invalidate the in-flight
    // frame even while its replacement is still coalesced on this side.
    if (mode === "realtime" || this.lastRenderMode === "realtime")
      this.post({ type: "render-intent", revision: ++this.renderRevision });
    this.lastRenderMode = mode;
    const frame = Math.floor(time * fps + 1e-6);
    if (mode === "playback" && this.lastRequestedPlaybackFrame >= 0 && frame > this.lastRequestedPlaybackFrame)
      this.skippedRenderFrames += Math.max(0, frame - this.lastRequestedPlaybackFrame - 1);
    this.lastRequestedPlaybackFrame = mode === "playback" ? frame : -1;
    if (this.pendingRender?.mode === "playback") this.skippedRenderFrames++;
    this.pendingRender = {
      revision: this.renderRevision,
      time,
      cache,
      mode,
      fps,
      requestedAt: performance.timeOrigin + performance.now(),
      sceneSettings,
      previewView,
      focusClipId,
    };
    this.flushPendingRender();
  }

  private flushPendingRender() {
    if (this.renderInFlight) return;
    this.flushPendingTimeline();
    if (!this.pendingRender) return;
    const next = this.pendingRender;
    this.pendingRender = null;
    const sequence = ++this.renderSequence;
    const sceneSettingsPatch = diffSceneSettings(this.lastSceneSettings, next.sceneSettings);
    this.lastSceneSettings = next.sceneSettings;
    this.renderInFlight = true;
    this.post({
      type: "render",
      sequence,
      revision: next.revision,
      requestedAt: next.requestedAt,
      skippedFrames: this.skippedRenderFrames,
      time: next.time,
      cache: next.cache,
      mode: next.mode,
      fps: next.fps,
      previewView: next.previewView,
      ...(next.focusClipId ? { focusClipId: next.focusClipId } : {}),
      ...(sceneSettingsPatch ? { sceneSettingsPatch } : {}),
    });
  }

  private flushPendingTimeline() {
    if (!this.pendingTimelinePatch) return;
    const patch = this.pendingTimelinePatch;
    this.pendingTimelinePatch = null;
    this.post({ type: "timeline-patch", patch });
  }

  inspectMedia(file: File, assetId: string, _handle?: FileSystemFileHandle, initFile?: File) {
    const requestId = crypto.randomUUID();
    this.mediaFiles.set(assetId, { file, initFile, kind: "video" });
    return new Promise<MediaInfo>((resolve, reject) => {
      const timer = this.mediaRequestTimeout(requestId, reject);
      this.pending.set(requestId, { resolve, reject, timer });
      this.post({ type: "inspect-media", requestId, assetId, source: mediaFileSource(file), file, initFile });
    }).then((info) => {
      const registration = this.mediaFiles.get(assetId);
      if (registration && registration.file === file) registration.hasAudio = info.hasAudio;
      return info;
    });
  }

  inspectImage(file: File, assetId: string, _handle?: FileSystemFileHandle, svg?: SvgAssetSpec) {
    const requestId = crypto.randomUUID();
    this.mediaFiles.set(assetId, { file, kind: "image", svg });
    return new Promise<MediaInfo>((resolve, reject) => {
      const timer = this.mediaRequestTimeout(requestId, reject);
      this.pending.set(requestId, { resolve, reject, timer });
      this.post({ type: "inspect-image", requestId, assetId, source: mediaFileSource(file), file, svg });
    });
  }

  inspectModel(file: File, assetId: string, _handle?: FileSystemFileHandle) {
    const requestId = crypto.randomUUID();
    this.mediaFiles.set(assetId, { file, kind: "model" });
    return new Promise<MediaInfo>((resolve, reject) => {
      const timer = this.mediaRequestTimeout(requestId, reject);
      this.pending.set(requestId, { resolve, reject, timer });
      this.post({ type: "inspect-model", requestId, assetId, source: mediaFileSource(file), file });
    });
  }

  releaseMedia(assetId: string) {
    this.mediaFiles.delete(assetId);
    this.mediaBufferLoads.delete(assetId);
    this.post({ type: "release-media", assetId });
  }

  registerMediaFile(
    assetId: string,
    file: File,
    kind: "video" | "audio" | "image" | "model",
    initFile?: File,
    hasAudio?: boolean,
  ) {
    this.mediaFiles.set(assetId, { file, initFile, kind, hasAudio });
    if (this.requestedMediaAssets.has(assetId)) this.loadMediaBufferAsset(assetId);
  }

  setMediaReadGraph(graph: Omit<MediaReadGraph, "revision">) {
    const signature = JSON.stringify(graph);
    if (signature === this.mediaGraphSignature) return;
    this.mediaGraphSignature = signature;
    this.post({ type: "media-buffer-plan", graph: { ...graph, revision: ++this.mediaGraphRevision } });
  }

  private loadMediaBufferAsset(assetId: string) {
    const registration = this.mediaFiles.get(assetId);
    if (!registration || this.mediaBufferLoads.has(assetId)) return;
    this.mediaBufferLoads.add(assetId);
    this.post({
      type: "media-buffer-load",
      assetId,
      kind: registration.kind,
      source: mediaFileSource(registration.file),
      file: registration.file,
      initFile: registration.initFile,
      svg: registration.svg,
    });
  }

  decodeAudioPreview(assetId: string, startTime: number, endTime: number) {
    const requestId = crypto.randomUUID();
    return new Promise<AudioPreviewChunk[]>((resolve, reject) => {
      this.pendingAudio.set(requestId, { resolve, reject });
      this.post({ type: "decode-audio-preview", requestId, assetId, startTime, endTime });
    });
  }

  getMediaThumbnail(assetId: string, time = 0, timeline?: { width: number; height: number }, signal?: AbortSignal) {
    if (signal?.aborted) return Promise.reject(new DOMException("Thumbnail canceled", "AbortError"));
    const requestId = crypto.randomUUID();
    return new Promise<MediaThumbnail>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        const pendingRequest = this.pendingThumbnails.get(requestId);
        if (!pendingRequest || !this.pendingThumbnails.delete(requestId)) return;
        pendingRequest.cleanupAbort?.();
        this.post({ type: "cancel-request", requestId });
        reject(new Error("サムネイル生成がタイムアウトしました"));
      }, 30_000);
      const onAbort = () => {
        if (!this.pendingThumbnails.delete(requestId)) return;
        window.clearTimeout(timer);
        this.post({ type: "cancel-request", requestId });
        reject(new DOMException("Thumbnail canceled", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pendingThumbnails.set(requestId, {
        resolve,
        reject,
        timer,
        ...(signal ? { cleanupAbort: () => signal.removeEventListener("abort", onAbort) } : {}),
      });
      this.post({ type: "media-thumbnail", requestId, assetId, time, ...(timeline ? { timeline } : {}) });
    });
  }

  private mediaRequestTimeout(requestId: string, reject: (reason: Error) => void) {
    return window.setTimeout(() => {
      if (!this.pending.delete(requestId)) return;
      this.post({ type: "cancel-request", requestId });
      reject(new Error("メディア解析がタイムアウトしました"));
    }, 30_000);
  }

  pick(ndcX: number, ndcY: number, coalesce = false) {
    return new Promise<PreviewPickResult>((resolve) => {
      const tail = this.pickQueue.at(-1);
      if (coalesce && tail?.coalescible) {
        tail.ndcX = ndcX;
        tail.ndcY = ndcY;
        tail.resolves.push(resolve);
      } else {
        this.pickQueue.push({ ndcX, ndcY, coalescible: coalesce, resolves: [resolve] });
      }
      this.flushPendingPick();
    });
  }

  setTextCaret(clipId: string | undefined, offset: number, visible: boolean) {
    this.post({ type: "text-caret", clipId, offset, visible });
  }

  moveInspectorCamera(operation: "orbit" | "pan" | "walk" | "dolly", deltaX: number, deltaY: number) {
    this.post({ type: "inspector-camera", operation, deltaX, deltaY });
  }

  setTransformHandles(clipId?: string) {
    this.post({ type: "transform-handles", clipId });
  }

  setCameraHandles(visible: boolean) {
    this.post({ type: "camera-handles", visible });
  }

  cameraHandleDrag(phase: "start" | "move" | "end", ndcX: number, ndcY: number, handle?: CameraHandleKind) {
    const requestId = crypto.randomUUID();
    return new Promise<CameraHandleTransform | undefined>((resolve) => {
      this.pendingCameraHandleDrags.set(requestId, resolve);
      if (phase === "start" && handle) this.post({ type: "camera-handle-drag", requestId, phase, handle, ndcX, ndcY });
      else if (phase !== "start") this.post({ type: "camera-handle-drag", requestId, phase, ndcX, ndcY });
      else {
        this.pendingCameraHandleDrags.delete(requestId);
        resolve(undefined);
      }
    });
  }

  loadRendererPlugin(plugin: RendererPluginBundle) {
    const requestId = crypto.randomUUID();
    const request = new Promise<RendererPluginInfo>((resolve, reject) => {
      this.pendingPlugins.set(requestId, { resolve, reject });
      this.post({ type: "plugin-load", requestId, plugin });
    });
    return request.then(
      (loaded) => {
        if (loaded.status === "active") this.exportPlugins.set(plugin.id, plugin);
        else this.exportPlugins.delete(plugin.id);
        return loaded;
      },
      (error) => {
        this.exportPlugins.delete(plugin.id);
        throw error;
      },
    );
  }

  unloadRendererPlugin(pluginId: string) {
    this.exportPlugins.delete(pluginId);
    this.post({ type: "plugin-unload", pluginId });
  }

  private flushPendingPick() {
    if (this.pickInFlight || !this.pickQueue.length) return;
    const next = this.pickQueue.shift()!;
    this.pickInFlight = true;
    const requestId = crypto.randomUUID();
    this.pendingPicks.set(requestId, (result) => {
      for (const resolve of next.resolves) resolve(result);
      this.pickInFlight = false;
      this.flushPendingPick();
    });
    this.post({ type: "pick", requestId, ndcX: next.ndcX, ndcY: next.ndcY });
  }

  exportVideo(
    settings: ExportSettings,
    duration: number,
    clips: RenderClip[],
    sceneSettings: SceneSettings,
    audioChannels: "stereo" | "mono",
    destination?: { handle?: FileSystemFileHandle; initHandle?: FileSystemFileHandle },
  ) {
    const requestId = crypto.randomUUID();
    this.activeExportRequestId = requestId;
    return this.runVideoExportWorker(requestId, settings, duration, clips, sceneSettings, audioChannels, destination);
  }

  cancelExport() {
    const session = this.activeExportSession;
    const requestId = this.activeExportRequestId;
    this.activeExportRequestId = undefined;
    if (session && session.requestId === requestId) session.cancel();
  }

  private async runVideoExportWorker(
    requestId: string,
    settings: ExportSettings,
    duration: number,
    clips: RenderClip[],
    sceneSettings: SceneSettings,
    audioChannels: "stereo" | "mono",
    destination?: { handle?: FileSystemFileHandle; initHandle?: FileSystemFileHandle },
  ) {
    const exportGeneration = this.generation;
    const mediaDestination = await createExportDestination(destination?.handle);
    let initDestination: ExportDestination | undefined;
    try {
      if (settings.format === "cmaf") initDestination = await createExportDestination(destination?.initHandle);
      if (exportGeneration !== this.generation || this.activeExportRequestId !== requestId)
        throw new DOMException("Export canceled", "AbortError");
    } catch (error) {
      await mediaDestination.abort();
      await initDestination?.abort();
      throw error;
    }
    const assetIds = collectExportAssetIds(clips, sceneSettings, this.exportGeometries.values());
    const mediaRegistrations: Array<{ assetId: string; registration: RegisteredMediaFile }> = [];
    for (const assetId of assetIds) {
      const registration = this.mediaFiles.get(assetId);
      if (!registration) {
        await mediaDestination.abort();
        await initDestination?.abort();
        throw new Error(`書き出し素材 ${assetId} がありません`);
      }
      mediaRegistrations.push({ assetId, registration });
    }
    const releaseFiles = mediaRegistrations.map(({ registration }) => retainRemoteFile(registration.file));
    const mediaBufferMaxBytes = 128 * 1024 * 1024;
    return new Promise<ExportResult>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = this.workerFactory();
      } catch (error) {
        if (this.activeExportRequestId === requestId) this.activeExportRequestId = undefined;
        for (const release of releaseFiles) release();
        void mediaDestination.abort();
        void initDestination?.abort();
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      const channel = new MessageChannel();
      const port = channel.port1;
      const session: ExportWorkerSession = { requestId, worker, port, cancel: () => undefined };
      this.activeExportSession = session;
      let started = false;
      let settled = false;
      const cleanup = () => {
        if (this.activeExportSession === session) this.activeExportSession = undefined;
        if (this.activeExportRequestId === requestId) this.activeExportRequestId = undefined;
        port.close();
        worker.terminate();
        for (const release of releaseFiles) release();
      };
      const succeed = async (result: ExportResult) => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          const file = await mediaDestination.finish(result.mimeType);
          const initFile = await initDestination?.finish("video/mp4");
          resolve({ ...result, file, initFile });
        } catch (error) {
          await mediaDestination.abort();
          await initDestination?.abort();
          reject(error);
        }
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        void Promise.allSettled([mediaDestination.abort(), initDestination?.abort()]).then(() => reject(error));
      };
      session.cancel = () => fail(new DOMException("Export canceled", "AbortError"));
      const start = () => {
        if (started || settled) return;
        started = true;
        try {
          for (const { assetId, registration } of mediaRegistrations) {
            port.postMessage({
              type: "export-media-register",
              assetId,
              kind: registration.kind,
              source: mediaFileSource(registration.file),
              file: registration.file,
              initFile: registration.initFile,
              svg: registration.svg,
              hasAudio: registration.hasAudio,
            } satisfies EngineRequest);
          }
          for (const [fontId, retainedBuffer] of this.exportFontBuffers) {
            const buffer = retainedBuffer.slice(0);
            port.postMessage({ type: "font-register", fontId, buffer } satisfies EngineRequest, [buffer]);
          }
          for (const [fontId, variation] of this.exportFontVariations) {
            port.postMessage({
              type: "font-variation-register",
              fontId,
              sourceFontId: variation.sourceFontId,
              variations: variation.variations,
            } satisfies EngineRequest);
          }
          for (const object of this.exportGeometries.values())
            port.postMessage({ type: "geometry-upsert", object } satisfies EngineRequest);
          for (const plugin of this.exportPlugins.values())
            port.postMessage({ type: "plugin-load", requestId: crypto.randomUUID(), plugin } satisfies EngineRequest);
          port.postMessage({
            type: "export",
            requestId,
            settings,
            duration,
            clips,
            sceneSettings,
            audioChannels,
          } satisfies EngineRequest);
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
        }
      };
      port.onmessage = (event: MessageEvent<EngineResponse>) => {
        const message = event.data;
        if (message.type === "export-write") {
          const target = message.target === "init" ? initDestination : mediaDestination;
          void (
            target ? target.write(message.data, message.position) : Promise.reject(new Error("出力先がありません"))
          ).then(
            () => {
              if (!settled)
                port.postMessage({ type: "export-write-ack", sequence: message.sequence } satisfies EngineRequest);
            },
            (error) => fail(error instanceof Error ? error : new Error(String(error))),
          );
        } else if (message.type === "ready") start();
        else if (message.type === "export-progress" && message.requestId === requestId) this.onMessage(message);
        else if (message.type === "export-complete" && message.requestId === requestId) succeed(message);
        else if (message.type === "export-canceled" && message.requestId === requestId)
          fail(new DOMException("Export canceled", "AbortError"));
        else if (message.type === "plugin-state" && message.plugin.status === "error")
          fail(new Error(message.plugin.error || `${message.plugin.name}: モジュールを読み込めませんでした`));
        else if (message.type === "error") fail(new Error(message.message));
      };
      port.start();
      worker.onerror = (event) => {
        event.preventDefault();
        fail(new Error(event.message || "書き出しWorkerの初期化に失敗しました"));
      };
      try {
        const canvas = new OffscreenCanvas(2, 2);
        const message: Extract<EngineRequest, { type: "init" }> = {
          type: "init",
          canvas,
          port: channel.port2,
          width: 2,
          height: 2,
          dpr: 1,
          previewCache: { enabled: false, maxBytes: 1 },
          mediaBufferMaxBytes,
        };
        worker.postMessage(message, [canvas, channel.port2]);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  exportStill(width: number, height: number, time: number, clips: RenderClip[], sceneSettings: SceneSettings) {
    const requestId = crypto.randomUUID();
    return new Promise<ExportResult>((resolve, reject) => {
      this.pendingExports.set(requestId, { resolve, reject });
      this.post({ type: "export-still", requestId, width, height, time, clips, sceneSettings });
    });
  }

  configurePreviewCache(enabled: boolean, maxBytes: number) {
    if (!this.port) {
      this.initialPreviewCache = { enabled, maxBytes };
      return;
    }
    this.post({ type: "preview-cache-settings", enabled, maxBytes });
  }
  clearCache() {
    this.post({ type: "clear-cache" });
  }
  upsertGeometry(object: SceneObjectSpec) {
    this.exportGeometries.set(object.id, object);
    this.post({ type: "geometry-upsert", object });
  }
  removeGeometry(id: string) {
    this.exportGeometries.delete(id);
    this.post({ type: "geometry-remove", id });
  }
  registerFont(fontId: string, buffer: ArrayBuffer) {
    this.exportFontBuffers.set(fontId, buffer.slice(0));
    this.post({ type: "font-register", fontId, buffer }, [buffer]);
  }
  registerFontVariation(fontId: string, sourceFontId: string, variations: FontVariationSettings) {
    this.exportFontVariations.set(fontId, { sourceFontId, variations: { ...variations } });
    this.post({ type: "font-variation-register", fontId, sourceFontId, variations });
  }
}

function mediaFileSource(file: File): MediaFileSource {
  return {
    name: file.name,
    type: file.type,
    size: file.size,
    lastModified: file.lastModified,
  };
}

function mergeTimelinePatches(previous: TimelinePatch | null, next: TimelinePatch): TimelinePatch {
  if (!previous) return next;
  const upserts = new Map(previous.upserts.map((clip) => [clip.id, clip]));
  const removes = new Set(previous.removes);
  for (const id of next.removes) {
    upserts.delete(id);
    removes.add(id);
  }
  for (const clip of next.upserts) {
    removes.delete(clip.id);
    upserts.set(clip.id, clip);
  }
  return { revision: next.revision, upserts: [...upserts.values()], removes: [...removes] };
}

function diffSceneSettings(previous: SceneSettings | null, next: SceneSettings): SceneSettingsPatch | null {
  if (!previous)
    return {
      background: next.background,
      camera: next.camera,
      cameras: next.cameras,
      cameraCuts: next.cameraCuts ?? null,
      renderer: next.renderer,
      lights: next.lights,
      keyframes: next.keyframes ?? null,
    };
  const patch: SceneSettingsPatch = {};
  const background = diffRecord(previous.background, next.background);
  const camera = diffRecord(previous.camera, next.camera);
  const renderer = diffRecord(previous.renderer, next.renderer);
  if (background) patch.background = background;
  if (camera) patch.camera = camera;
  if (!sameValue(previous.cameras, next.cameras)) patch.cameras = next.cameras;
  if (!sameValue(previous.cameraCuts, next.cameraCuts)) patch.cameraCuts = next.cameraCuts ?? null;
  if (renderer) patch.renderer = renderer;
  if (!sameValue(previous.lights, next.lights)) patch.lights = next.lights;
  if (!sameValue(previous.keyframes, next.keyframes)) patch.keyframes = next.keyframes ?? null;
  return Object.keys(patch).length ? patch : null;
}

function diffRecord<T extends object>(previous: T, next: T): Partial<T> | null {
  const patch: Partial<T> = {};
  for (const key of Object.keys(next) as Array<keyof T>) {
    if (!sameValue(previous[key], next[key])) patch[key] = next[key];
  }
  return Object.keys(patch).length ? patch : null;
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const a = left[index];
    const b = right[index];
    if (Object.is(a, b)) continue;
    if (
      typeof a !== "object" ||
      a === null ||
      typeof b !== "object" ||
      b === null ||
      JSON.stringify(a) !== JSON.stringify(b)
    )
      return false;
  }
  return true;
}
