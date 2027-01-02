import { BUILT_IN_OBJECT_PROPERTIES } from "../modules/built-in-objects";
import {
  applyModulePropertyDefaults,
  contributionProperties,
  numericPropertyParameters,
  modulePropertyValues,
  updateModuleProperty,
  type ModulePropertyValue,
} from "../modules/module-properties";
import { objectProperties, effectProperties } from "../modules/module-catalog";
import type { ModuleReference } from "../modules/module-types";
import { moduleParameterValues } from "../modules/module-validation";
import { applySceneClipEffects } from "../domain/scene-clip-effects";
import { evaluateCameraAtTime, transformCamera, cameraKeyframeValues } from "../domain/camera-transforms";
import { ProjectPersistence } from "./services/project-persistence";
import { createEffect as createCatalogEffect, normalizeEffectParameters } from "../domain/effect-catalog";
import { combineFontCatalog, timelineFontId } from "../fonts/font-catalog";
import { clipHasAudio } from "../domain/clip-audio";
import { EditorPluginService, upsertPlugin } from "./services/editor-plugin-service";
import { EditorFontService } from "./services/editor-font-service";
import { AudioPreviewService } from "./services/audio-preview-service";
import { createInitialEditorState } from "./editor-state";
import { defaultSceneSettings, defaultLayout } from "../domain/editor-defaults";
import { evaluateClipNumber, evaluateSceneNumber } from "../domain/keyframe-interpolation";
import { playbackSpeed, splitSourceOffsets } from "../domain/clip-source-time";
import type { EngineResponse } from "../protocol/engine-protocol";
import { collectExportAssetIds } from "../domain/export-resources";

import { retainRemoteFile } from "./s3-media-source";
import type {
  AudioProcessingSpec,
  CameraHandleKind,
  CameraSettings,
  ClipEffect,
  ClipEffectKind,
  ClipKeyframe,
  ClipMask,
  ClipPropertyActionKind,
  ContextMenuState,
  EditorLayout,
  EditorSettings,
  EditorState,
  ExportSettings,
  GeometryKind,
  KeyframeProperty,
  MediaAsset,
  RenderClip,
  SceneKeyframe,
  SceneObjectSpec,
  SceneSettings,
  TimelineClip,
} from "../domain/editor-types";
import {
  applicableClipActionKinds,
  resetPatchForClipAction,
  resolveClipPropertyActions,
  resolveColorGrading,
} from "./clip-actions";
import { estimateRetainedBytes } from "./history-memory";
import { EngineClient } from "./engine-client";
import { VirtualTimeline } from "./virtual-timeline";
import {
  assignTimelineGroups,
  expandGroupToValidBoundary,
  hasGroupBoundaryCrossing,
  MIN_GROUP_HEIGHT,
  placeTimelineClip,
  timelineGroupDescendants,
} from "./timeline-groups";
import { removeHandleProject, saveHandleProject } from "../persistence/handle-project-store";

import { createProjectDocument, parseProjectDocument, type ProjectDocument } from "../project/project-document";
import { clampTimelineVerticalZoom, clampTimelineZoom } from "./timeline-zoom";
import { MediaReadPlanner } from "./media-read-graph";
import { resolveAudioProcessing } from "../domain/audio-processing";
import {
  DEFAULT_COMPOSITION_SIZE,
  normalizeBackgroundSize,
  normalizeCompositionDimension,
} from "../domain/composition-size";
import { alignExportRangeToSequence, DEFAULT_SEQUENCE_DURATION, sequenceEnd } from "../domain/sequence-duration";

import { translateCurrent as t } from "../i18n/locale";

import { AUDIO_WAVEFORM_VERSION } from "../domain/audio-waveform";
import { orderedTimelineFilters, orderedVisualClips } from "./timeline-draw-order";
import { defaultThreeGeometry, isThreeGeometryKind, threeGeometryClassName } from "../protocol/three-geometry-catalog";
import { nativePreviewPixelRatio } from "../protocol/preview-resolution";
import {
  createEmptyTimelineKeyframe,
  resolveTimelineKeyframeTime,
  scaleTimelineKeyframeTimes,
  shouldScaleTimelineKeyframesWithDuration,
} from "./timeline-keyframe";
import { isSvgImageFile, isTextureImageFile, mediaKindForFile } from "./media-format";

import type { PreviewTextCaretLocation } from "../protocol/engine-protocol";

type Listener = () => void;

const MiB = 1024 * 1024;

interface ClipboardPayload {
  type: "gfxutl/timeline-object";
  version: 2;
  clips: TimelineClip[];
}

type ProjectHistoryState = Pick<
  EditorState,
  | "projectName"
  | "fps"
  | "duration"
  | "snapEnabled"
  | "background"
  | "assets"
  | "clips"
  | "markers"
  | "loopPlayback"
  | "settings"
  | "exportSettings"
>;

type HistorySnapshot = Partial<ProjectHistoryState>;
const HISTORY_MAX_BYTES = 32 * 1024 * 1024;

const HISTORY_KEYS = new Set<keyof EditorState>([
  "projectName",
  "fps",
  "duration",
  "snapEnabled",
  "background",
  "assets",
  "clips",
  "markers",
  "loopPlayback",
  "settings",
  "exportSettings",
]);
const PERSISTED_KEYS = new Set<keyof EditorState>([...HISTORY_KEYS, "fonts", "plugins"]);

export class EditorController {
  private persistence: ProjectPersistence;
  private schedulePersistence() {
    this.persistence.schedulePersistence();
  }
  private plugins: EditorPluginService;
  loadGitHubRendererPlugin = (...args: Parameters<EditorPluginService["loadGitHubRendererPlugin"]>) =>
    this.plugins.loadGitHubRendererPlugin(...args);
  loadModule = () => this.plugins.loadRendererPlugin();
  loadGitHubModule = (repository: string, ref = "", path = "") =>
    this.plugins.loadGitHubRendererPlugin(repository, ref, path);
  reloadModule = (id: string) => this.plugins.reloadRendererPlugin(id);
  removeModule = (id: string) => this.plugins.removeRendererPlugin(id);
  loadRendererPlugin = (...args: Parameters<EditorPluginService["loadRendererPlugin"]>) =>
    this.plugins.loadRendererPlugin(...args);
  reloadRendererPlugin = (...args: Parameters<EditorPluginService["reloadRendererPlugin"]>) =>
    this.plugins.reloadRendererPlugin(...args);
  removeRendererPlugin = (...args: Parameters<EditorPluginService["removeRendererPlugin"]>) =>
    this.plugins.removeRendererPlugin(...args);
  private fonts: EditorFontService;
  setTextFont = (...args: Parameters<EditorFontService["setTextFont"]>) => this.fonts.setTextFont(...args);
  setTextFontVariations = (...args: Parameters<EditorFontService["setTextFontVariations"]>) =>
    this.fonts.setTextFontVariations(...args);
  loadFontPreview = (...args: Parameters<EditorFontService["loadFontPreview"]>) => this.fonts.loadFontPreview(...args);
  loadFacetypeFont = (...args: Parameters<EditorFontService["loadFacetypeFont"]>) =>
    this.fonts.loadFacetypeFont(...args);
  loadFontVariationAxes = (...args: Parameters<EditorFontService["loadFontVariationAxes"]>) =>
    this.fonts.loadFontVariationAxes(...args);
  loadFonts = (...args: Parameters<EditorFontService["loadFonts"]>) => this.fonts.loadFonts(...args);
  private audio: AudioPreviewService;

  private state = createInitialEditorState();
  private projectGeneration = 0;
  private listeners = new Set<Listener>();
  private textCaretListeners = new Set<(location: PreviewTextCaretLocation) => void>();
  private engine: EngineClient;
  private virtualTimeline = new VirtualTimeline();
  private mediaReadPlanner = new MediaReadPlanner();
  private previewCanvases = new WeakSet<HTMLCanvasElement>();
  private frame = 0;
  private lastTick = 0;
  private playbackStartedAt = 0;
  private playbackStartTime = 0;
  private canvasReady = false;
  private lastPlaybackFrame = -1;
  private renderClipSource: readonly TimelineClip[] | null = null;
  private renderClipCache: RenderClip[] = [];
  private renderNodeCache = new WeakMap<TimelineClip, { context: string; node: RenderClip }>();
  private renderClipContextSignature = "";
  private mediaPlanClipSource: readonly TimelineClip[] | null = null;
  private mediaPlanAssetSource: readonly MediaAsset[] | null = null;
  private mediaPlanTimeBucket = -1;
  private previewMetricTimer = 0;
  private pendingPreviewFrames = 0;
  private pendingCachedFrames = 0;
  private pendingPreviewSource: "realtime" | "cache" = "realtime";
  private previewCacheTimer = 0;

  private fontRegistrationScheduled = false;

  private memoryClipboard: ClipboardPayload | null = null;

  private explorerFiles = new Map<
    string,
    { file?: File; handle?: FileSystemFileHandle; loadFile?: () => Promise<File> }
  >();
  private remoteFileReleases = new Map<string, () => void>();
  private runtimeFiles = new Map<string, File>();
  private runtimeInitFiles = new Map<string, File>();
  private runtimeAssetLoads = new Map<string, Promise<void>>();
  private runtimeReadyAssetIds = new Set<string>();

  private undoStack: HistorySnapshot[] = [];
  private redoStack: HistorySnapshot[] = [];
  private historySuspended = false;
  private lastHistorySignature = "";
  private lastHistoryAt = 0;
  private previewTextDraft?: { clipId: string; text: string; originalText?: string; originalName: string };
  private previewTextCaretClipId?: string;
  private projectFileHandle?: FileSystemFileHandle;

  private cameraHandleDragQueue: Promise<void> = Promise.resolve();
  private cameraHandleDragGeneration = 0;
  private cameraHandleDragTime = 0;

  constructor(workerFactory: () => Worker) {
    this.engine = new EngineClient(workerFactory, (message) => this.onEngineMessage(message));
    this.audio = new AudioPreviewService({
      getState: () => this.state,
      engine: this.engine,
      update: (patch) => this.updateRuntime(patch),
      notify: (message) => this.toast(message),
    });
    this.fonts = new EditorFontService({
      getState: () => this.state,
      getGeneration: () => this.projectGeneration,
      engine: this.engine,
      update: (patch) => this.update(patch),
      updateRuntime: (patch) => this.updateRuntime(patch),
      updateClip: (id, patch) => this.updateClip(id, patch),
      renderPreview: (cache) => this.renderPreview(cache),
      notify: (message) => this.toast(message),
    });
    this.plugins = new EditorPluginService({
      getState: () => this.state,
      engine: this.engine,
      update: (patch) => this.update(patch),
      persist: () => this.schedulePersistence(),
      notify: (message) => this.toast(message),
    });
    this.persistence = new ProjectPersistence({
      getState: () => this.state,
      document: () => this.currentProjectDocument(),
      update: (patch) => this.updateRuntime(patch),
      hydrateFonts: (fonts) => this.fonts.hydrateGoogleFontEntries(fonts),
      registerFonts: () => this.fonts.registerTimelineFonts(),
      reloadPlugin: (id) => this.plugins.reloadRendererPlugin(id),
      attachPluginDirectory: (id, handle) => this.plugins.pluginDirectories.set(id, handle),
      assetPriority: (id) => this.assetRestorePriority(id),
      restoreAsset: (id, permission) => this.restoreAssetFile(id, permission),
      render: (cache) => this.renderPreview(cache),
    });
    this.engine.configurePreviewCache(this.state.settings.ramPreviewEnabled, this.state.settings.ramPreviewMaxBytes);
  }

  private disposed = false;
  private retainCount = 0;
  retain() {
    if (this.disposed) throw new Error("Editor runtime has been disposed");
    this.retainCount++;
  }
  release() {
    if (this.retainCount > 0 && --this.retainCount === 0) this.dispose();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.resetProjectRuntime();
    this.audio.dispose();
    this.fonts.dispose();
    this.plugins.dispose();
    this.engine.dispose();
    this.listeners.clear();
    this.textCaretListeners.clear();
    this.started = false;
  }
  private started = false;
  start() {
    if (this.disposed) throw new Error("Editor runtime has been disposed");
    if (this.started) return;
    this.started = true;
    void this.fonts.restoreLocalFonts();
    void this.fonts.restoreGoogleFonts().catch(() => {
      /* The font picker retries and reports remote catalog failures. */
    });
    void this.persistence.restoreHandleProjects();
  }

  getSnapshot = () => this.state;
  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  subscribePreviewTextCaret = (listener: (location: PreviewTextCaretLocation) => void) => {
    this.textCaretListeners.add(listener);
    return () => {
      this.textCaretListeners.delete(listener);
    };
  };

  /** One command boundary for history, dirty state, cache invalidation, persistence and preview. */
  private commitEdit(patch: Partial<EditorState>) {
    this.update(patch);
    this.invalidatePreviewCache();
    this.schedulePersistence();
    this.renderPreview(false);
  }

  private update(patch: Partial<EditorState>) {
    if (patch.clips) {
      const duration = sequenceEnd(patch.clips, patch.fps ?? this.state.fps, patch.duration ?? this.state.duration);
      patch.duration = duration;
      const currentTime = patch.currentTime ?? this.state.currentTime;
      if (currentTime > duration) patch.currentTime = duration;
    }
    if (patch.duration !== undefined) {
      patch.exportSettings = alignExportRangeToSequence(
        patch.exportSettings ?? this.state.exportSettings,
        patch.duration,
      );
    }
    this.recordHistory(patch);
    if (
      patch.projectDirty === undefined &&
      Object.keys(patch).some((key) => PERSISTED_KEYS.has(key as keyof EditorState))
    )
      patch.projectDirty = true;
    const nextState = { ...this.state, ...patch };
    if (
      !nextState.selectedClipId &&
      nextState.selectedClipIds.length === 0 &&
      !nextState.selectedAssetId &&
      nextState.selectedCameraKeyframeIds.length === 0
    ) {
      nextState.backgroundSelected = true;
    }
    this.state = nextState;
    if (patch.clips) this.audio.scheduleAudioPreparation();
    if (patch.clips && !this.fontRegistrationScheduled) {
      this.fontRegistrationScheduled = true;
      queueMicrotask(() => {
        this.fontRegistrationScheduled = false;
        void this.fonts.registerTimelineFonts();
      });
    }
    this.listeners.forEach((listener) => listener());
  }

  private updateRuntime(patch: Partial<EditorState>) {
    const historySuspended = this.historySuspended;
    this.historySuspended = true;
    try {
      this.update({ ...patch, projectDirty: this.state.projectDirty });
    } finally {
      this.historySuspended = historySuspended;
    }
  }

  private historySnapshot(state = this.state): ProjectHistoryState {
    return {
      projectName: state.projectName,
      fps: state.fps,
      duration: state.duration,
      snapEnabled: state.snapEnabled,
      background: state.background,
      assets: state.assets,
      clips: state.clips,
      markers: state.markers,
      loopPlayback: state.loopPlayback,
      settings: state.settings,
      exportSettings: state.exportSettings,
    };
  }

  private recordHistory(patch: Partial<EditorState>) {
    if (this.historySuspended) return;
    const keys = Object.keys(patch)
      .filter((key) => HISTORY_KEYS.has(key as keyof EditorState))
      .sort();
    if (!keys.length) return;
    const signature = keys.join("|");
    const now = performance.now();
    this.redoStack.length = 0;
    if (signature !== this.lastHistorySignature || now - this.lastHistoryAt > 350) {
      this.undoStack.push(this.historyDelta(keys));
      if (this.undoStack.length > 100) this.undoStack.shift();
      this.trimHistory();
    }
    this.lastHistorySignature = signature;
    this.lastHistoryAt = now;
    patch.canUndo = this.undoStack.length > 0;
    patch.canRedo = false;
  }

  private historyDelta(keys: string[]): HistorySnapshot {
    const snapshot = this.historySnapshot();
    return Object.fromEntries(keys.map((key) => [key, snapshot[key as keyof ProjectHistoryState]]));
  }

  private trimHistory() {
    while (
      this.undoStack.length + this.redoStack.length > 1 &&
      estimateRetainedBytes([...this.undoStack, ...this.redoStack]) > HISTORY_MAX_BYTES
    ) {
      if (this.undoStack.length) this.undoStack.shift();
      else this.redoStack.shift();
    }
    // An individual edit can exceed the budget; retain no unbounded history entry.
    if (estimateRetainedBytes([...this.undoStack, ...this.redoStack]) > HISTORY_MAX_BYTES) {
      this.undoStack.length = 0;
      this.redoStack.length = 0;
    }
  }

  private restoreHistory(delta: HistorySnapshot, canUndo: boolean, canRedo: boolean) {
    const snapshot = { ...this.historySnapshot(), ...delta };
    const duration = sequenceEnd(snapshot.clips, snapshot.fps, snapshot.duration);
    const exportSettings = alignExportRangeToSequence(snapshot.exportSettings, duration);
    const selectedClipIds = this.state.selectedClipIds.filter((id) => snapshot.clips.some((clip) => clip.id === id));
    const selectedClipId = snapshot.clips.some((clip) => clip.id === this.state.selectedClipId)
      ? this.state.selectedClipId
      : (selectedClipIds.at(-1) ?? null);
    const selectionWasClip = this.state.selectedClipId !== null || this.state.selectedClipIds.length > 0;
    const selectedAssetId = selectionWasClip
      ? (snapshot.clips.find((clip) => clip.id === selectedClipId)?.assetId ?? null)
      : this.state.selectedAssetId;
    const sceneKeyframeIds = new Set(snapshot.background.scene.keyframes?.map((keyframe) => keyframe.id) ?? []);
    const selectedCameraKeyframeIds = this.state.selectedCameraKeyframeIds.filter((id) => sceneKeyframeIds.has(id));
    this.historySuspended = true;
    this.state = {
      ...this.state,
      ...snapshot,
      duration,
      exportSettings,
      currentTime: Math.min(this.state.currentTime, duration),
      canUndo,
      canRedo,
      selectedClipId,
      selectedClipIds,
      selectedCameraKeyframeIds,
      selectedAssetId,
      backgroundSelected:
        !selectedClipId && selectedClipIds.length === 0 && !selectedAssetId && selectedCameraKeyframeIds.length === 0
          ? true
          : this.state.backgroundSelected,
    };
    this.historySuspended = false;
    this.renderClipSource = null;
    this.engine.clearCache();
    this.schedulePersistence();
    this.renderPreview(false);
    void this.fonts.registerTimelineFonts();
    if (this.state.playing) this.audio.syncAudioPlayback(true, true);
    this.listeners.forEach((listener) => listener());
  }

  undo = () => {
    const snapshot = this.undoStack.pop();
    if (!snapshot) return;
    this.redoStack.push(this.historyDelta(Object.keys(snapshot)));
    this.trimHistory();
    this.restoreHistory(snapshot, this.undoStack.length > 0, this.redoStack.length > 0);
    this.lastHistorySignature = "";
  };

  redo = () => {
    const snapshot = this.redoStack.pop();
    if (!snapshot) return;
    this.undoStack.push(this.historyDelta(Object.keys(snapshot)));
    this.trimHistory();
    this.restoreHistory(snapshot, this.undoStack.length > 0, this.redoStack.length > 0);
    this.lastHistorySignature = "";
  };

  private invalidatePreviewCache() {
    window.clearTimeout(this.previewCacheTimer);
    this.previewCacheTimer = window.setTimeout(() => {
      if (!this.state.playing) this.renderPreview(true);
    }, 180);
  }

  private currentProjectDocument(): ProjectDocument {
    return createProjectDocument({
      name: this.state.projectName,
      fps: this.state.fps,
      duration: this.state.duration,
      background: this.state.background,
      assets: this.state.assets,
      clips: this.state.clips,
      markers: this.state.markers,
      loopPlayback: this.state.loopPlayback,
      settings: this.state.settings,
      exportSettings: this.state.exportSettings,
      fonts: this.state.fonts,
      plugins: this.state.plugins,
    });
  }

  private assetRestorePriority(assetId: string) {
    const clip = this.state.clips.find(
      (item) =>
        item.assetId === assetId &&
        item.start <= this.state.currentTime + 5 &&
        item.start + item.duration >= this.state.currentTime - 1,
    );
    return clip ? Math.max(0, clip.start - this.state.currentTime) : Number.MAX_SAFE_INTEGER;
  }

  saveProject = async () => {
    try {
      const project = this.currentProjectDocument();
      const filename = `${project.name.replace(/[\\/:*?"<>|]/g, "-") || "Untitled Project"}.gfxutl`;
      if (!this.projectFileHandle && window.showSaveFilePicker) {
        this.projectFileHandle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: "GfxUtl Project", accept: { "application/json": [".gfxutl"] } }],
        });
      }
      const json = JSON.stringify(project, null, 2);
      if (this.projectFileHandle) {
        const writable = await this.projectFileHandle.createWritable();
        await writable.write(json);
        await writable.close();
      } else {
        const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        const anchor = window.document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
      this.schedulePersistence();
      this.update({ projectDirty: false });
      this.toast(t("{name} を保存しました", { name: filename }));
    } catch (error) {
      if ((error as DOMException).name !== "AbortError")
        this.toast(
          error instanceof Error
            ? t("保存失敗: {message}", { message: error.message })
            : t("プロジェクトを保存できませんでした"),
        );
    }
  };

  saveProjectAs = async () => {
    this.projectFileHandle = undefined;
    await this.saveProject();
  };

  openProject = async () => {
    try {
      let file: File;
      if (window.showOpenFilePicker) {
        const handles = await window.showOpenFilePicker({
          multiple: false,
          types: [{ description: "GfxUtl Project", accept: { "application/json": [".gfxutl"] } }],
        });
        this.projectFileHandle = handles[0];
        file = await handles[0].getFile();
      } else file = await this.openWithInput(".gfxutl,application/json");
      const project = parseProjectDocument(await file.text());
      this.fonts.hydrateGoogleFontEntries(project.fonts);
      const assets = project.assets.map((asset) => {
        const connected =
          this.state.assets.find((item) => item.sourcePath && item.sourcePath === asset.sourcePath) ??
          this.state.assets.find((item) => item.name === asset.name && item.size === asset.size);
        return connected
          ? { ...asset, handle: connected.handle, initHandle: connected.initHandle, fileStatus: connected.fileStatus }
          : { ...asset, fileStatus: "missing" as const };
      });
      const files = assets.flatMap((asset) => {
        const connected =
          this.state.assets.find((item) => item.sourcePath && item.sourcePath === asset.sourcePath) ??
          this.state.assets.find((item) => item.name === asset.name && item.size === asset.size);
        const file = connected && this.runtimeFiles.get(connected.id);
        return file
          ? [
              {
                id: asset.id,
                file,
                initFile: this.runtimeInitFiles.get(connected!.id),
                release: retainRemoteFile(file),
              },
            ]
          : [];
      });
      this.resetProjectRuntime();
      this.historySuspended = true;
      this.update({
        playing: false,
        canUndo: false,
        canRedo: false,
        exportStatus: "idle",
        exportProgress: 0,
        projectName: project.name,
        fps: project.fps,
        duration: project.duration,
        background: normalizeBackgroundSize(project.background),
        assets,
        clips: project.clips,
        markers: project.markers,
        loopPlayback: project.loopPlayback,
        settings: project.settings,
        exportSettings: project.exportSettings,
        fonts: combineFontCatalog(project.fonts, this.state.fonts),
        plugins: project.plugins.map((plugin) => ({
          ...plugin,
          moduleCount: 0,
          status: "error" as const,
          error: t(
            plugin.source
              ? "再読込でGitHubから復元できます"
              : "再利用するにはモジュールのディレクトリを選択してください",
          ),
        })),
        selectedClipId: null,
        selectedClipIds: [],
        selectedCameraKeyframeIds: [],
        previewClipTabs: [],
        activePreviewClipId: null,
        previewCropClipId: null,
        activePreviewView: "camera",
        selectedAssetId: null,
        backgroundSelected: true,
        projectDirty: false,
      });
      this.renderClipSource = null;
      this.historySuspended = false;
      for (const entry of files) {
        this.registerAvailableFile(entry.id, entry.file, entry.initFile);
        entry.release();
      }
      this.engine.configurePreviewCache(project.settings.ramPreviewEnabled, project.settings.ramPreviewMaxBytes);
      this.engine.clearCache();
      this.renderPreview(true);
      void this.fonts.registerTimelineFonts();
      this.schedulePersistence();
      this.toast(t("{name} を開きました", { name: project.name }));
    } catch (error) {
      if ((error as DOMException).name !== "AbortError")
        this.toast(error instanceof Error ? error.message : t("プロジェクトを開けませんでした"));
    }
  };

  newProject = () => {
    if (this.state.projectDirty) {
      this.update({ dialog: { kind: "new-project" } });
      return;
    }
    this.createNewProject();
  };

  private resetProjectRuntime() {
    this.projectGeneration++;
    this.audio.reset();
    window.cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.persistence.reset();
    window.clearTimeout(this.previewCacheTimer);
    window.clearTimeout(this.previewMetricTimer);
    this.pendingPreviewFrames = 0;
    this.pendingCachedFrames = 0;
    this.plugins.reset();
    this.engine.resetProject();
    for (const release of this.remoteFileReleases.values()) release();
    this.remoteFileReleases.clear();
    this.runtimeFiles.clear();
    this.runtimeInitFiles.clear();
    this.runtimeReadyAssetIds.clear();
    this.runtimeAssetLoads.clear();

    this.fonts.reset();
    for (const source of this.explorerFiles.values()) if (source.handle || source.loadFile) source.file = undefined;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.lastHistorySignature = "";
    this.memoryClipboard = null;
    this.previewTextDraft = undefined;
    this.previewTextCaretClipId = undefined;
    this.virtualTimeline = new VirtualTimeline();
    this.mediaReadPlanner = new MediaReadPlanner();
    this.renderClipSource = null;
    this.renderClipCache = [];
    this.renderNodeCache = new WeakMap();
    this.mediaPlanClipSource = null;
    this.mediaPlanAssetSource = null;
    this.mediaPlanTimeBucket = -1;
    window.dispatchEvent(new Event("gfxutl:project-reset"));
  }

  private createNewProject() {
    this.resetProjectRuntime();
    this.projectFileHandle = undefined;
    this.historySuspended = true;
    this.update({
      canUndo: false,
      canRedo: false,
      exportStatus: "idle",
      exportProgress: 0,
      projectName: "Untitled Project",
      fps: 30,
      duration: DEFAULT_SEQUENCE_DURATION,
      currentTime: 0,
      playing: false,
      background: {
        id: "background",
        name: t("背景オブジェクト"),
        color: 0xffffff,
        ...DEFAULT_COMPOSITION_SIZE,
        scene: structuredClone(defaultSceneSettings),
      },
      assets: [],
      clips: [],
      markers: [],
      loopPlayback: false,
      selectedClipId: null,
      selectedClipIds: [],
      selectedCameraKeyframeIds: [],
      previewClipTabs: [],
      activePreviewClipId: null,
      previewCropClipId: null,
      activePreviewView: "camera",
      selectedAssetId: null,
      backgroundSelected: true,
      exportSettings: { ...createInitialEditorState().exportSettings },
      plugins: [],
      projectDirty: false,
    });
    this.historySuspended = false;
    this.audio.stopAudioPreview();
    this.engine.clearCache();
    this.renderClipSource = null;
    this.renderPreview(true);
    this.schedulePersistence();
  }

  openMarkerRenameDialog = (markerId: string) => {
    const marker = this.state.markers.find((item) => item.id === markerId);
    if (marker) this.update({ dialog: { kind: "rename-marker", markerId, value: marker.label } });
  };

  updateDialogValue = (value: string) => {
    const dialog = this.state.dialog;
    if (dialog?.kind === "rename-marker") this.update({ dialog: { ...dialog, value } });
  };

  dismissDialog = () => this.update({ dialog: null });

  confirmDialog = () => {
    const dialog = this.state.dialog;
    if (!dialog) return;
    this.update({ dialog: null });
    if (dialog.kind === "new-project") {
      this.createNewProject();
      return;
    }
    const label = dialog.value.trim();
    if (label) this.updateMarker(dialog.markerId, { label });
  };

  private async restoreAssetFile(assetId: string, requestPermission: boolean) {
    const generation = this.projectGeneration;
    const asset = this.state.assets.find((item) => item.id === assetId);
    if (!asset?.handle) return false;
    try {
      let permission = await queryReadPermission(asset.handle);
      if (permission !== "granted" && requestPermission) permission = await requestReadPermission(asset.handle);
      let initPermission = asset.initHandle ? await queryReadPermission(asset.initHandle) : "granted";
      if (asset.initHandle && initPermission !== "granted" && requestPermission)
        initPermission = await requestReadPermission(asset.initHandle);
      if (permission !== "granted" || initPermission !== "granted") {
        this.updateRuntime({
          assets: this.state.assets.map((item) =>
            item.id === assetId ? { ...item, fileStatus: "permission-required" } : item,
          ),
        });
        return false;
      }
      const file = await asset.handle.getFile();
      const initFile = await asset.initHandle?.getFile();
      if (generation !== this.projectGeneration) return false;
      this.registerAvailableFile(asset.id, file, initFile);
      const changed = asset.size !== file.size || asset.lastModified !== file.lastModified || Boolean(initFile);
      const info: Partial<MediaAsset> = { size: file.size, lastModified: file.lastModified };
      if (changed)
        Object.assign(info, await this.registerRuntimeFile(asset, file, initFile), {
          waveformPeaks: undefined,
          waveformVersion: undefined,
        });
      this.updateRuntime({
        assets: this.state.assets.map((item) =>
          item.id === assetId ? { ...item, ...info, fileStatus: "ready" } : item,
        ),
      });
      if (this.assetRestorePriority(assetId) !== Number.MAX_SAFE_INTEGER) this.renderPreview(true);
      return true;
    } catch {
      this.updateRuntime({
        assets: this.state.assets.map((item) => (item.id === assetId ? { ...item, fileStatus: "missing" } : item)),
      });
      return false;
    }
  }

  restoreMediaAccess = async (assetId?: string) => {
    const targets = this.state.assets.filter(
      (asset) => asset.handle && (!assetId || asset.id === assetId) && asset.fileStatus !== "ready",
    );
    if (!targets.length) return;
    this.update({
      assets: this.state.assets.map((asset) =>
        targets.some((target) => target.id === asset.id) ? { ...asset, fileStatus: "loading" } : asset,
      ),
    });
    const results = await Promise.all(targets.map((asset) => this.restoreAssetFile(asset.id, true)));
    const restored = results.filter(Boolean).length;
    this.toast(
      restored
        ? t("{count} 件のメディアを再接続しました", { count: restored })
        : t("ファイルへのアクセス許可が必要です"),
    );
    this.renderPreview(true);
  };

  relinkAsset = async (assetId: string) => {
    const generation = this.projectGeneration;
    const asset = this.state.assets.find((item) => item.id === assetId);
    if (!asset) return;
    try {
      let file: File;
      let handle: FileSystemFileHandle | undefined;
      if (window.showOpenFilePicker) {
        [handle] = await window.showOpenFilePicker({ multiple: false });
        file = await handle.getFile();
      } else file = await this.openWithInput("video/*,audio/*,image/*,.m4s,.cmfv,.cmfa,.svg,.hdr,.exr,.glb");
      if (mediaKindForFile(file) !== asset.kind) throw new Error(t("同じ種類の素材を選択してください"));
      const pending: MediaAsset = {
        ...asset,
        handle,
        size: file.size,
        lastModified: file.lastModified,
        fileStatus: "loading",
      };
      let initFile: File | undefined;
      let initHandle: FileSystemFileHandle | undefined;
      if (isCmafMediaSegmentName(file.name)) {
        if (window.showOpenFilePicker) {
          [initHandle] = await window.showOpenFilePicker({
            multiple: false,
            types: [{ description: "CMAF Initialization Segment", accept: { "video/mp4": [".mp4"] } }],
          });
          initFile = await initHandle.getFile();
        } else initFile = await this.openWithInput(".mp4,video/mp4");
      }
      if (generation !== this.projectGeneration) return;
      const pendingWithInit: MediaAsset = { ...pending, initHandle };
      this.update({ assets: this.state.assets.map((item) => (item.id === assetId ? pendingWithInit : item)) });
      const info = await this.registerRuntimeFile(pendingWithInit, file, initFile);
      const retainWaveform =
        asset.kind === "audio" &&
        asset.size === file.size &&
        asset.lastModified === file.lastModified &&
        asset.waveformVersion === AUDIO_WAVEFORM_VERSION;
      const ready: MediaAsset = {
        ...pendingWithInit,
        ...info,
        waveformPeaks: retainWaveform ? asset.waveformPeaks : undefined,
        waveformVersion: retainWaveform ? asset.waveformVersion : undefined,
        fileStatus: "ready",
      };
      this.update({ assets: this.state.assets.map((item) => (item.id === assetId ? ready : item)) });
      if (handle) {
        await saveHandleProject(ready).catch(() => undefined);
      }
      this.renderPreview(true);
      this.schedulePersistence();
      this.toast(t("{name} を再接続しました", { name: asset.name }));
    } catch (error) {
      if ((error as DOMException).name !== "AbortError")
        this.toast(error instanceof Error ? error.message : t("素材を再接続できませんでした"));
    }
  };

  private async registerRuntimeFile(asset: MediaAsset, file: File, initFile?: File) {
    const generation = this.projectGeneration;
    this.registerAvailableFile(asset.id, file, initFile);
    this.runtimeReadyAssetIds.delete(asset.id);
    const svg =
      asset.kind === "image" && isSvgImageFile(file)
        ? await import("./svg-image").then((module) => module.parseSvgImageFile(file))
        : undefined;
    if (generation !== this.projectGeneration) throw new DOMException("Project changed", "AbortError");
    const info =
      asset.kind === "image"
        ? await this.engine.inspectImage(file, asset.id, asset.handle, svg)
        : asset.kind === "model"
          ? await this.engine.inspectModel(file, asset.id, asset.handle)
          : await this.engine.inspectMedia(file, asset.id, asset.handle, initFile);
    if (generation !== this.projectGeneration) throw new DOMException("Project changed", "AbortError");
    this.runtimeReadyAssetIds.add(asset.id);
    return info;
  }

  private registerAvailableFile(assetId: string, file: File, initFile?: File) {
    if (this.runtimeFiles.get(assetId) !== file) {
      this.remoteFileReleases.get(assetId)?.();
      this.remoteFileReleases.set(assetId, retainRemoteFile(file));
    }
    this.runtimeFiles.set(assetId, file);
    if (initFile) this.runtimeInitFiles.set(assetId, initFile);
    else this.runtimeInitFiles.delete(assetId);
    const kind = this.state.assets.find((asset) => asset.id === assetId)?.kind;
    if (kind && !(kind === "image" && isSvgImageFile(file)))
      this.engine.registerMediaFile(
        assetId,
        file,
        kind,
        initFile,
        this.state.assets.find((asset) => asset.id === assetId)?.hasAudio,
      );
  }

  private ensureAssetRuntime(assetId: string) {
    if (this.runtimeReadyAssetIds.has(assetId)) return Promise.resolve();
    const pending = this.runtimeAssetLoads.get(assetId);
    if (pending) return pending;
    const generation = this.projectGeneration;
    const request = (async () => {
      const asset = this.state.assets.find((item) => item.id === assetId);
      if (!asset) throw new Error("Media asset is unavailable");
      const file = this.runtimeFiles.get(assetId) ?? (await asset.handle?.getFile());
      if (!file) throw new Error("Media file access is unavailable");
      const initFile = this.runtimeInitFiles.get(assetId) ?? (await asset.initHandle?.getFile());
      if (generation !== this.projectGeneration) throw new DOMException("Project changed", "AbortError");
      const info = await this.registerRuntimeFile(asset, file, initFile);
      this.updateRuntime({
        assets: this.state.assets.map((item) =>
          item.id === assetId
            ? { ...item, ...info, size: file.size, lastModified: file.lastModified, fileStatus: "ready" }
            : item,
        ),
      });
    })().finally(() => {
      if (generation === this.projectGeneration) this.runtimeAssetLoads.delete(assetId);
    });
    this.runtimeAssetLoads.set(assetId, request);
    return request;
  }

  private onEngineMessage(message: EngineResponse) {
    if (message.type === "text-caret-position") {
      if (message.clipId === this.previewTextCaretClipId)
        this.textCaretListeners.forEach((listener) => listener(message));
    } else if (message.type === "ready") {
      this.update({
        engine: message.backend,
        mediaBunnyReady: message.mediaBunnyReady,
        cameraProjection: message.cameraProjection,
      });
      this.renderPreview(true);
    } else if (message.type === "cache") {
      this.update({
        cache: {
          ...this.state.cache,
          usedBytes: message.usedBytes,
          maxBytes: message.maxBytes,
          entries: message.entries,
        },
      });
    } else if (message.type === "media-buffer-state") {
      const resident = new Set(message.residentAssetIds);
      for (const id of this.runtimeReadyAssetIds) if (!resident.has(id)) this.runtimeReadyAssetIds.delete(id);
      this.update({
        mediaBuffer: {
          totalEstimatedBytes: message.totalEstimatedBytes,
          totalBudgetBytes: message.totalBudgetBytes,
          renderTargetBytes: message.renderTargetBytes,
          cpuBytes: message.cpuBytes,
          gpuBytes: message.gpuBytes,
          sourceBytes: message.sourceBytes,
          overBudgetBytes: message.overBudgetBytes,
          usedBytes: message.usedBytes,
          maxBytes: message.maxBytes,
          entries: message.residentAssetIds.length,
          pending: message.requestedAssetIds.length,
          instances: message.instanceCount,
        },
      });
    } else if (message.type === "export-progress") {
      this.update({ exportProgress: message.progress });
    } else if (message.type === "video-frame-ready") {
      this.update({ videoFramesRendered: this.state.videoFramesRendered + 1 });
    } else if (message.type === "geometry-ready") {
      this.update({ geometryObjectsReady: this.state.geometryObjectsReady + 1 });
    } else if (message.type === "scene-object-count") {
      this.update({ activeSceneObjects: message.count });
    } else if (message.type === "image-object-count") {
      this.update({ activeImageObjects: message.count });
    } else if (message.type === "render-complete") {
      if (message.videoFramesReady)
        this.update({ videoFramesRendered: this.state.videoFramesRendered + message.videoFramesReady });
      if (message.rendererStats) this.update({ rendererStats: message.rendererStats });
      if (message.previewSource) this.recordPreviewMetric(message.previewSource);
    } else if (message.type === "plugin-state") {
      if (!this.state.plugins.some((plugin) => plugin.id === message.plugin.id)) return;
      this.update({ plugins: upsertPlugin(this.state.plugins, message.plugin) });
    } else if (message.type === "error") {
      if (message.engineUnavailable) this.update({ engine: "unsupported" });
      this.toast(message.message);
    }
  }

  private recordPreviewMetric(source: "realtime" | "cache") {
    this.pendingPreviewFrames++;
    this.pendingCachedFrames += source === "cache" ? 1 : 0;
    this.pendingPreviewSource = source;
    if (source !== this.state.previewSource) this.flushPreviewMetrics();
    else if (!this.previewMetricTimer)
      this.previewMetricTimer = window.setTimeout(() => this.flushPreviewMetrics(), 250);
  }

  private flushPreviewMetrics() {
    window.clearTimeout(this.previewMetricTimer);
    this.previewMetricTimer = 0;
    if (!this.pendingPreviewFrames) return;
    const frames = this.pendingPreviewFrames;
    const cached = this.pendingCachedFrames;
    this.pendingPreviewFrames = 0;
    this.pendingCachedFrames = 0;
    this.update({
      previewSource: this.pendingPreviewSource,
      previewFramesRendered: this.state.previewFramesRendered + frames,
      cachedFramesDisplayed: this.state.cachedFramesDisplayed + cached,
    });
  }

  private previewDpr() {
    return nativePreviewPixelRatio(window.devicePixelRatio);
  }

  connectPreview(canvas: HTMLCanvasElement, width: number, height: number, dpr = this.previewDpr()) {
    if (this.previewCanvases.has(canvas)) return;
    this.previewCanvases.add(canvas);
    if (!("transferControlToOffscreen" in canvas)) {
      this.update({ engine: "unsupported" });
      return;
    }
    const offscreen = canvas.transferControlToOffscreen();
    if (this.canvasReady) this.engine.attachCanvas(offscreen, width, height, nativePreviewPixelRatio(dpr));
    else {
      this.canvasReady = true;
      this.engine.init(offscreen, width, height, nativePreviewPixelRatio(dpr));
    }
    this.renderPreview(true);
  }

  resizePreview(width: number, height: number, dpr = this.previewDpr()) {
    if (this.canvasReady) this.engine.resize(width, height, nativePreviewPixelRatio(dpr));
  }

  renderPreview(cache = false) {
    if (!this.canvasReady) return;
    const renderClips = this.getRenderClips();
    const patch = this.virtualTimeline.reconcile(renderClips);
    if (patch) this.engine.patchTimeline(patch);
    const mediaPlanTimeBucket = Math.floor(this.state.currentTime * 2);
    if (
      this.mediaPlanClipSource !== this.state.clips ||
      this.mediaPlanAssetSource !== this.state.assets ||
      this.mediaPlanTimeBucket !== mediaPlanTimeBucket
    ) {
      this.mediaPlanClipSource = this.state.clips;
      this.mediaPlanAssetSource = this.state.assets;
      this.mediaPlanTimeBucket = mediaPlanTimeBucket;
      this.engine.setMediaReadGraph(
        this.mediaReadPlanner.build(this.state.clips, this.state.assets, this.state.currentTime),
      );
    }
    const activePreviewClip = this.state.activePreviewClipId
      ? this.state.clips.find((clip) => clip.id === this.state.activePreviewClipId)
      : undefined;
    // Audio tabs replace the visual surface with the waveform editor. Do not
    // spend decode/GPU work on the canvas hidden behind that active tab.
    if (activePreviewClip?.kind === "audio") return;
    if (this.state.playing) {
      const frame = Math.floor(this.state.currentTime * this.state.fps);
      if (frame === this.lastPlaybackFrame) return;
      this.lastPlaybackFrame = frame;
    } else {
      this.lastPlaybackFrame = -1;
    }
    const previewView = this.state.activePreviewClipId ? "camera" : this.state.activePreviewView;
    this.engine.render(
      this.state.currentTime,
      cache && this.state.settings.ramPreviewEnabled && !this.state.activePreviewClipId && previewView === "camera",
      this.state.playing ? "playback" : "realtime",
      this.state.fps,
      this.state.background.scene,
      previewView,
      this.state.activePreviewClipId ?? undefined,
    );
  }

  private getRenderClips(): RenderClip[] {
    const renderClipContextSignature = [
      this.state.background.width,
      this.state.background.height,
      this.state.background.scene.camera.orthographicHeight,
      this.state.background.scene.camera.zoom,
      this.state.assets.map((asset) => `${asset.id}:${asset.kind}:${asset.hasAudio === true}`).join(","),
    ].join(":");
    if (this.renderClipSource === this.state.clips && this.renderClipContextSignature === renderClipContextSignature)
      return this.renderClipCache;
    const visualSolo = this.state.clips.some((clip) => clip.solo && clip.kind !== "group" && clip.kind !== "audio");
    const audioSolo = this.state.clips.some((clip) => clip.solo && clipHasAudio(clip, this.state.assets));
    const visualClips = this.state.clips
      .filter((clip) => clip.kind !== "group" && clip.kind !== "filter")
      .map((clip) =>
        this.previewTextDraft?.clipId === clip.id ? { ...clip, text: this.previewTextDraft.text } : clip,
      );
    const filters = orderedTimelineFilters(this.state.clips).filter(
      (clip) => !clip.muted && (!visualSolo || clip.solo),
    );
    this.renderClipSource = this.state.clips;
    this.renderClipContextSignature = renderClipContextSignature;
    const nodeContext = JSON.stringify([renderClipContextSignature, visualSolo, audioSolo, filters]);
    this.renderClipCache = visualClips.map((clip) => {
      const cached = this.renderNodeCache.get(clip);
      if (cached?.context === nodeContext) return cached.node;
      const node: RenderClip = {
        id: clip.id,
        assetId: clip.assetId,
        start: clip.start,
        duration: clip.duration,
        offset: clip.offset,
        positionX: clip.positionX ?? 0,
        positionY: clip.positionY ?? 0,
        positionZ: clip.positionZ ?? 0,
        scale: clip.scale ?? 100,
        scaleX: clip.scaleX ?? 100,
        scaleY: clip.scaleY ?? 100,
        rotation: clip.rotation ?? 0,
        rotationX: clip.rotationX ?? 0,
        rotationY: clip.rotationY ?? 0,
        visible: (clip.visible ?? true) && !clip.muted && (!visualSolo || clip.solo === true || clip.kind === "audio"),
        layer: clip.layer ?? 0,
        parentId: clip.parentId,
        opacity: clip.opacity ?? 100,
        transitionIn: Math.max(0, clip.transitionIn ?? 0),
        transitionOut: Math.max(0, clip.transitionOut ?? 0),
        volume: clip.muted || (audioSolo && !clip.solo) ? -60 : (clip.volume ?? 0),
        pan: clip.pan ?? 0,
        speed: clip.speed ?? 100,
        audioProcessing: clip.audioProcessing,
        cropLeft: clip.cropLeft ?? 0,
        cropRight: clip.cropRight ?? 0,
        cropTop: clip.cropTop ?? 0,
        cropBottom: clip.cropBottom ?? 0,
        effects: clip.effects ?? [],
        colorGrading: resolveColorGrading(clip.colorGrading),
        propertyActionOrder: resolveClipPropertyActions(clip).map((action) => action.kind),
        filterStack:
          clip.kind === "audio"
            ? []
            : filters
                .filter(
                  (filter) => filter.start < clip.start + clip.duration && filter.start + filter.duration > clip.start,
                )
                .map((filter) => ({
                  id: filter.id,
                  start: filter.start,
                  duration: filter.duration,
                  enabled: filter.visible !== false,
                  positionX: filter.positionX ?? 0,
                  positionY: filter.positionY ?? 0,
                  positionZ: filter.positionZ ?? 0,
                  scale: filter.scale ?? 100,
                  scaleX: filter.scaleX ?? 100,
                  scaleY: filter.scaleY ?? 100,
                  rotation: filter.rotation ?? 0,
                  opacity: filter.opacity ?? 100,
                  compositionAspect: this.state.background.width / Math.max(1, this.state.background.height),
                  effects: filter.effects ?? [],
                  keyframes: filter.keyframes ?? [],
                })),
        masks: clip.masks ?? [],
        keyframes: clip.keyframes ?? [],
        particleSystem: clip.particleSystem,
        modelAnimation: clip.modelAnimation,
        modelAnimationLayers: clip.modelAnimationLayers ? structuredClone(clip.modelAnimationLayers) : undefined,
        modelBonePoses: clip.modelBonePoses ? structuredClone(clip.modelBonePoses) : undefined,
        instanceCount: clip.instanceCount ?? 1,
        instanceSpacing: clip.instanceSpacing ?? 2.5,
        renderOrder: 0,
        sceneObject: this.sceneObjectForClip(clip),
      };
      this.renderNodeCache.set(clip, { context: nodeContext, node });
      return node;
    });
    return this.renderClipCache;
  }

  private sceneObjectForClip(clip: TimelineClip): SceneObjectSpec | undefined {
    if (clip.kind !== "title" && clip.kind !== "object") return undefined;
    if (clip.particleSystem) return undefined;
    const isText2D = clip.kind === "title" && clip.textMode === "2d";
    const visual = applySceneClipEffects(clip);
    const previewPixelsPerWorldUnit =
      (this.state.background.height / Math.max(0.001, this.state.background.scene.camera.orthographicHeight)) *
      Math.max(0.001, this.state.background.scene.camera.zoom);
    const geometry =
      clip.kind === "title"
        ? isText2D
          ? {
              id: `${clip.id}:text2d`,
              kind: "text2d" as const,
              text: clip.text ?? clip.name,
              fontId: timelineFontId(clip),
              fontFamily: clip.fontFamily,
              fontVariations: clip.fontVariations,
              size: clip.fontSize ?? 1.2,
              letterSpacing: clip.letterSpacing ?? 0,
              bold: clip.textBold ?? false,
              italic: clip.textItalic ?? false,
              underline: clip.textUnderline ?? false,
              textAlign: clip.textAlign ?? "center",
              color: clip.textColor ?? 0x202020,
              outlineColor: clip.textOutlineColor ?? 0xffffff,
              outlineWidth: clip.textOutlineWidth ?? 0,
              rasterPixelsPerUnit: previewPixelsPerWorldUnit * Math.max(visual.scaleX, visual.scaleY),
            }
          : {
              id: `${clip.id}:text`,
              kind: "text" as const,
              text: clip.text ?? clip.name,
              fontId: clip.fontId,
              fontFamily: clip.fontFamily,
              fontVariations: clip.fontVariations,
              size: clip.fontSize ?? 1.2,
              depth: clip.textDepth ?? 0.12,
              letterSpacing: clip.letterSpacing ?? 0,
              curveSegments: 8,
              bevelEnabled: false,
            }
        : clip.geometry;
    if (!geometry) return undefined;
    const instanceCount = Math.max(1, Math.min(1_000, Math.floor(clip.instanceCount ?? 1)));
    const instanceSpacing = clip.instanceSpacing ?? 2.5;
    return {
      id: `timeline:${clip.id}`,
      geometry,
      primitive: clip.primitive ?? "mesh",
      material: {
        kind: clip.kind === "title" ? "basic" : (clip.material?.kind ?? "standard"),
        color:
          clip.kind === "title"
            ? isText2D
              ? 0xffffff
              : (clip.textColor ?? 0x202020)
            : (clip.material?.color ?? clip.textColor ?? 0x3d73a0),
        ...clip.material,
        effects: clip.effects ?? [],
        masks: clip.masks ?? [],
        opacity: visual.opacity,
        side: clip.kind === "title" ? "double" : (clip.material?.side ?? "front"),
        depthTest: true,
        depthWrite: isText2D ? false : (clip.opacity ?? 100) >= 100,
        transparent: true,
        outlineColor: clip.kind === "title" && !isText2D ? (clip.textOutlineColor ?? 0xffffff) : undefined,
        outlineWidth: clip.kind === "title" && !isText2D ? (clip.textOutlineWidth ?? 0.02) : undefined,
      },
      transform: {
        position: [visual.positionX, visual.positionY, (clip.positionZ ?? 0) / 100],
        rotation: [((clip.rotationX ?? 0) * Math.PI) / 180, ((clip.rotationY ?? 0) * Math.PI) / 180, visual.rotation],
        scale: [visual.scaleX, visual.scaleY, Math.max(0.001, (clip.scale ?? 100) / 100)],
      },
      renderOrder: 0,
      visible: clip.visible ?? true,
      layer: clip.layer ?? 0,
      parentId: clip.parentId ? `timeline:${clip.parentId}` : undefined,
      instances:
        clip.kind === "object" && instanceCount > 1
          ? Array.from({ length: instanceCount }, (_, index) => ({
              position: [(index - (instanceCount - 1) / 2) * instanceSpacing, 0, 0] as [number, number, number],
            }))
          : undefined,
      castShadow: clip.castShadow ?? clip.kind === "object",
      receiveShadow: clip.receiveShadow ?? clip.kind === "object",
    };
  }

  setTime = (time: number) => {
    this.update({ currentTime: Math.max(0, Math.min(time, this.state.duration)) });
    if (this.state.playing) {
      this.playbackStartTime = this.state.currentTime;
      this.playbackStartedAt = performance.now();
    }
    this.renderPreview(true);
    this.audio.syncAudioPlayback(this.state.playing, true);
  };

  togglePlayback = () => {
    const playing = !this.state.playing;
    const focusedAudio = this.state.clips.find(
      (clip) => clip.id === this.state.activePreviewClipId && clip.kind === "audio",
    );
    if (
      playing &&
      focusedAudio &&
      (this.state.currentTime < focusedAudio.start ||
        this.state.currentTime >= focusedAudio.start + focusedAudio.duration)
    ) {
      this.state = { ...this.state, currentTime: focusedAudio.start };
    }
    if (
      playing &&
      this.state.loopPlayback &&
      (this.state.currentTime < this.state.exportSettings.startTime ||
        this.state.currentTime >= this.state.exportSettings.endTime)
    ) {
      this.state = { ...this.state, currentTime: this.state.exportSettings.startTime };
    }
    this.update({ playing });
    if (playing) {
      const renderClips = this.getRenderClips();
      this.engine.syncTimeline(this.virtualTimeline.snapshot(renderClips));
      this.lastTick = performance.now();
      this.playbackStartedAt = this.lastTick;
      this.playbackStartTime = this.state.currentTime;
      this.renderPreview(false);
      this.frame = requestAnimationFrame(this.tick);
      this.audio.syncAudioPlayback(true, true);
    } else {
      cancelAnimationFrame(this.frame);
      this.audio.syncAudioPlayback(false);
      this.renderPreview(true);
    }
  };

  private tick = (now: number) => {
    if (!this.state.playing) return;
    this.lastTick = now;
    const next = this.playbackStartTime + (now - this.playbackStartedAt) / 1000;
    const playbackEnd = this.state.loopPlayback
      ? Math.min(this.state.duration, this.state.exportSettings.endTime)
      : this.state.duration;
    if (next >= playbackEnd && this.state.loopPlayback) {
      const start = Math.max(0, Math.min(this.state.exportSettings.startTime, playbackEnd - 1 / this.state.fps));
      this.playbackStartedAt = now;
      this.playbackStartTime = start;
      this.update({ currentTime: start });
      this.audio.syncAudioPlayback(true, true);
      this.renderPreview(false);
      this.frame = requestAnimationFrame(this.tick);
      return;
    }
    if (next >= this.state.duration) {
      this.update({ currentTime: 0, playing: false });
      this.audio.syncAudioPlayback(false);
      this.renderPreview(true);
      return;
    }
    const nextFrame = Math.floor(next * this.state.fps);
    const currentFrame = Math.floor(this.state.currentTime * this.state.fps);
    if (nextFrame !== currentFrame) {
      this.update({ currentTime: next });
      this.audio.syncAudioPlayback(true);
      this.renderPreview(false);
    }
    this.frame = requestAnimationFrame(this.tick);
  };

  nudge = (frames: number) => this.setTime(this.state.currentTime + frames / this.state.fps);
  setZoom = (zoom: number) => this.update({ zoom: clampTimelineZoom(zoom) });
  setTimelineVerticalZoom = (zoom: number) => this.update({ timelineVerticalZoom: clampTimelineVerticalZoom(zoom) });
  toggleSnap = () => this.update({ snapEnabled: !this.state.snapEnabled });
  toggleLoopPlayback = () => this.update({ loopPlayback: !this.state.loopPlayback });
  addMarker = (time = this.state.currentTime, label?: string) => {
    const markerTime = this.snapTime(time);
    const existing = this.state.markers.find((marker) => Math.abs(marker.time - markerTime) < 0.5 / this.state.fps);
    if (existing) return;
    const colors = ["#f0c36a", "#72b7d2", "#c481d8", "#7dc58b"];
    this.update({
      markers: [
        ...this.state.markers,
        {
          id: crypto.randomUUID(),
          time: markerTime,
          label: label?.trim() || t("マーカー {number}", { number: this.state.markers.length + 1 }),
          color: colors[this.state.markers.length % colors.length],
        },
      ].sort((a, b) => a.time - b.time),
    });
    this.schedulePersistence();
  };
  updateMarker = (id: string, patch: Partial<EditorState["markers"][number]>) => {
    this.update({
      markers: this.state.markers
        .map((marker) => (marker.id === id ? { ...marker, ...patch, id: marker.id } : marker))
        .sort((a, b) => a.time - b.time),
    });
    this.schedulePersistence();
  };
  removeMarker = (id: string) => {
    this.update({ markers: this.state.markers.filter((marker) => marker.id !== id) });
    this.schedulePersistence();
  };
  selectClip = (id: string, additive = false) => {
    const clip = this.state.clips.find((item) => item.id === id);
    const selectedClipIds = additive
      ? this.state.selectedClipIds.includes(id)
        ? this.state.selectedClipIds.filter((item) => item !== id)
        : [...this.state.selectedClipIds, id]
      : [id];
    const selectedClipId = selectedClipIds.includes(id) ? id : (selectedClipIds.at(-1) ?? null);
    const selectedClip = this.state.clips.find((item) => item.id === selectedClipId);
    const previewable = clip && clip.kind !== "group" && clip.kind !== "filter";
    this.update({
      selectedClipId,
      selectedClipIds,
      selectedCameraKeyframeIds: [],
      selectedAssetId: selectedClip?.assetId ?? null,
      backgroundSelected: false,
      ...(previewable
        ? {
            previewClipTabs: this.state.previewClipTabs.includes(id)
              ? this.state.previewClipTabs
              : [...this.state.previewClipTabs, id],
            activePreviewClipId: id,
          }
        : clip?.kind === "filter"
          ? { activePreviewClipId: null, activePreviewView: "camera" as const }
          : {}),
    });
    if (previewable || clip?.kind === "filter") this.renderPreview(false);
  };
  selectClips = (ids: string[], additive = false) => {
    const selectedClipIds = additive ? [...new Set([...this.state.selectedClipIds, ...ids])] : ids;
    const selectedClipId = selectedClipIds.at(-1) ?? null;
    const clip = this.state.clips.find((item) => item.id === selectedClipId);
    const previewable = clip && clip.kind !== "group" && clip.kind !== "filter";
    this.update({
      selectedClipIds,
      selectedClipId,
      selectedCameraKeyframeIds: [],
      selectedAssetId: clip?.assetId ?? null,
      backgroundSelected: false,
      ...(previewable
        ? {
            previewClipTabs: this.state.previewClipTabs.includes(clip.id)
              ? this.state.previewClipTabs
              : [...this.state.previewClipTabs, clip.id],
            activePreviewClipId: clip.id,
          }
        : clip?.kind === "filter"
          ? { activePreviewClipId: null, activePreviewView: "camera" as const }
          : {}),
    });
    if (previewable || clip?.kind === "filter") this.renderPreview(false);
  };
  setPreviewTab = (clipId: string | null) => {
    if (clipId === null) {
      this.update({ activePreviewClipId: null, activePreviewView: "inspector" });
      this.renderPreview(false);
      return;
    }
    if (!this.state.previewClipTabs.includes(clipId)) return;
    const clip = this.state.clips.find((item) => item.id === clipId);
    if (!clip) return;
    this.update({
      activePreviewClipId: clipId,
      selectedClipId: clipId,
      selectedClipIds: [clipId],
      selectedCameraKeyframeIds: [],
      selectedAssetId: clip.assetId ?? null,
      backgroundSelected: false,
    });
    this.renderPreview(false);
  };
  setPreviewView = (view: "camera" | "inspector") => {
    this.update({
      activePreviewClipId: null,
      activePreviewView: view,
    });
    this.renderPreview(false);
  };
  closePreviewTab = (clipId: string) => {
    const previewClipTabs = this.state.previewClipTabs.filter((id) => id !== clipId);
    const activePreviewClipId = this.state.activePreviewClipId === clipId ? null : this.state.activePreviewClipId;
    this.update({
      previewClipTabs,
      activePreviewClipId,
      ...(this.state.activePreviewClipId === clipId ? { activePreviewView: "inspector" as const } : {}),
    });
    if (activePreviewClipId !== this.state.activePreviewClipId) this.renderPreview(false);
  };
  selectAsset = (id: string | null) =>
    this.update({
      selectedAssetId: id,
      selectedClipId: null,
      selectedClipIds: [],
      selectedCameraKeyframeIds: [],
      backgroundSelected: false,
    });
  renameAsset = (id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.update({ assets: this.state.assets.map((asset) => (asset.id === id ? { ...asset, name: trimmed } : asset)) });
    this.schedulePersistence();
  };
  removeAsset = (id: string) => {
    const referenced = new Set(this.state.clips.filter((clip) => clip.assetId === id).map((clip) => clip.id));
    if (referenced.size) this.removeClipIds(referenced);
    this.engine.releaseMedia(id);
    this.remoteFileReleases.get(id)?.();
    this.remoteFileReleases.delete(id);
    this.runtimeFiles.delete(id);
    this.runtimeInitFiles.delete(id);
    this.runtimeReadyAssetIds.delete(id);
    this.runtimeAssetLoads.delete(id);
    this.persistence.persistedHandleSignatures.delete(id);
    void removeHandleProject(id).catch(() => undefined);
    this.update({
      assets: this.state.assets.filter((asset) => asset.id !== id),
      selectedAssetId: this.state.selectedAssetId === id ? null : this.state.selectedAssetId,
    });
    this.schedulePersistence();
  };
  selectBackground = () =>
    this.update({
      backgroundSelected: true,
      selectedAssetId: null,
      selectedClipId: null,
      selectedClipIds: [],
      selectedCameraKeyframeIds: [],
    });
  selectCameraKeyframes = (ids: readonly string[]) => {
    const available = new Set(
      (this.state.background.scene.keyframes ?? [])
        .filter((keyframe) => keyframe.property.startsWith("camera."))
        .map((keyframe) => keyframe.id),
    );
    const selectedCameraKeyframeIds = [...new Set(ids)].filter((id) => available.has(id));
    this.update({
      selectedCameraKeyframeIds,
      selectedClipId: null,
      selectedClipIds: [],
      selectedAssetId: null,
      backgroundSelected: selectedCameraKeyframeIds.length === 0,
    });
  };
  updateBackground = (patch: Partial<EditorState["background"]>) => {
    const next = normalizeBackgroundSize({ ...this.state.background, ...patch });
    if (patch.color !== undefined)
      next.scene = { ...next.scene, background: { ...next.scene.background, color: patch.color } };
    const sizeChanged = next.width !== this.state.background.width || next.height !== this.state.background.height;
    this.update({
      background: next,
      backgroundSelected: true,
      ...(sizeChanged
        ? { exportSettings: { ...this.state.exportSettings, width: next.width, height: next.height } }
        : {}),
    });
    if (sizeChanged) this.engine.clearCache();
    this.invalidatePreviewCache();
    this.schedulePersistence();
    this.renderPreview(false);
  };
  updateBackgroundSize = (width: number, height: number) =>
    this.updateBackground({
      width: normalizeCompositionDimension(width, this.state.background.width),
      height: normalizeCompositionDimension(height, this.state.background.height),
    });
  updateSceneSettings = (patch: Partial<SceneSettings>) => {
    let cameras = patch.cameras ?? this.state.background.scene.cameras ?? [this.state.background.scene.camera];
    if (patch.camera) {
      const camera = { ...this.state.background.scene.camera, ...patch.camera };
      cameras = cameras.some((item) => item.id === camera.id)
        ? cameras.map((item) => (item.id === camera.id ? camera : item))
        : [...cameras, camera];
    }
    const scene = {
      ...this.state.background.scene,
      ...patch,
      background: { ...this.state.background.scene.background, ...patch.background },
      camera: { ...this.state.background.scene.camera, ...patch.camera },
      cameras,
      cameraCuts: patch.cameraCuts ?? this.state.background.scene.cameraCuts ?? [],
      renderer: { ...this.state.background.scene.renderer, ...patch.renderer },
      lights: patch.lights ?? this.state.background.scene.lights,
    };
    const sceneKeyframeIds = new Set(scene.keyframes?.map((keyframe) => keyframe.id) ?? []);
    const selectedCameraKeyframeIds = this.state.selectedCameraKeyframeIds.filter((id) => sceneKeyframeIds.has(id));
    this.commitEdit({
      background: { ...this.state.background, color: scene.background.color, scene },
      selectedCameraKeyframeIds,
      backgroundSelected: selectedCameraKeyframeIds.length === 0,
    });
  };
  addCamera = () => {
    const current = this.state.background.scene.camera;
    const cameras = this.state.background.scene.cameras ?? [current];
    const camera: CameraSettings = {
      ...structuredClone(current),
      id: crypto.randomUUID(),
      name: t("Camera {number}", { number: cameras.length + 1 }),
    };
    this.updateSceneSettings({ camera, cameras: [...cameras, camera] });
    this.schedulePersistence();
  };
  selectCamera = (cameraId: string) => {
    const camera = (this.state.background.scene.cameras ?? []).find((item) => item.id === cameraId);
    if (!camera) return;
    this.updateSceneSettings({ camera: structuredClone(camera) });
  };
  removeCurrentCamera = () => {
    const scene = this.state.background.scene;
    const cameras = scene.cameras ?? [scene.camera];
    if (cameras.length <= 1) return;
    const remaining = cameras.filter((camera) => camera.id !== scene.camera.id);
    this.updateSceneSettings({
      camera: remaining[0],
      cameras: remaining,
      cameraCuts: (scene.cameraCuts ?? []).filter((cut) => cut.cameraId !== scene.camera.id),
    });
    this.schedulePersistence();
  };
  addCameraCut = () => {
    const scene = this.state.background.scene;
    const tolerance = 0.5 / this.state.fps;
    const existing = (scene.cameraCuts ?? []).find((cut) => Math.abs(cut.time - this.state.currentTime) <= tolerance);
    const cut = { id: existing?.id ?? crypto.randomUUID(), time: this.state.currentTime, cameraId: scene.camera.id };
    const cameraCuts = [...(scene.cameraCuts ?? []).filter((item) => item.id !== cut.id), cut].sort(
      (a, b) => a.time - b.time,
    );
    this.updateSceneSettings({ cameraCuts });
    this.schedulePersistence();
  };
  removeCameraCut = (id: string) => {
    this.updateSceneSettings({
      cameraCuts: (this.state.background.scene.cameraCuts ?? []).filter((cut) => cut.id !== id),
    });
    this.schedulePersistence();
  };
  updateCameraPositionAxis = (axis: 0 | 1 | 2, value: number) => {
    const camera = this.state.background.scene.camera;
    const position = [...camera.position] as [number, number, number];
    const target = [...camera.target] as [number, number, number];
    const delta = value - position[axis];
    position[axis] = value;
    // X/Y are world-space truck/pedestal controls. Moving the target by the
    // same amount preserves the viewing direction instead of orbiting it.
    if (axis === 0 || axis === 1) target[axis] += delta;
    this.updateSceneSettings({ camera: { ...camera, position, target } });
  };
  addSceneKeyframe = (property: string, value: number, interpolation: SceneKeyframe["interpolation"] = "smooth") => {
    const keys = (this.state.background.scene.keyframes ?? []).map((keyframe) => ({
      ...keyframe,
      easing: keyframe.easing ? { ...keyframe.easing } : undefined,
    }));
    const tolerance = 0.5 / this.state.fps;
    const existing = keys.find(
      (keyframe) => keyframe.property === property && Math.abs(keyframe.time - this.state.currentTime) <= tolerance,
    );
    const keyframes: SceneKeyframe[] = existing
      ? keys.map((keyframe) =>
          keyframe.id === existing.id ? { ...keyframe, value, interpolation, time: this.state.currentTime } : keyframe,
        )
      : [...keys, { id: crypto.randomUUID(), property, value, time: this.state.currentTime, interpolation }];
    keyframes.sort((a, b) => a.time - b.time || a.property.localeCompare(b.property));
    this.updateSceneSettings({ keyframes });
    this.schedulePersistence();
  };
  updateSceneKeyframe = (id: string, patch: Partial<SceneKeyframe>) => {
    const keyframes = this.state.background.scene.keyframes ?? [];
    const source = keyframes.find((keyframe) => keyframe.id === id);
    const positionAxis = source?.property.match(/^camera\.position\.([01])$/)?.[1];
    const positionDelta =
      source && positionAxis !== undefined && patch.value !== undefined ? patch.value - source.value : 0;
    const pairedTargetProperty = positionAxis === undefined ? undefined : `camera.target.${positionAxis}`;
    const tolerance = 0.5 / this.state.fps;
    this.updateSceneSettings({
      keyframes: keyframes
        .map((keyframe) => {
          if (keyframe.id === id) return { ...keyframe, ...patch };
          if (
            pairedTargetProperty &&
            source &&
            keyframe.property === pairedTargetProperty &&
            Math.abs(keyframe.time - source.time) <= tolerance
          ) {
            return { ...keyframe, value: keyframe.value + positionDelta };
          }
          return keyframe;
        })
        .sort((a, b) => a.time - b.time),
    });
    this.schedulePersistence();
  };
  removeSceneKeyframe = (id: string) => {
    this.updateSceneSettings({
      keyframes: (this.state.background.scene.keyframes ?? []).filter((keyframe) => keyframe.id !== id),
    });
    this.schedulePersistence();
  };
  addCameraKeyframe = (
    requestedTime = this.state.currentTime,
    interpolation: SceneKeyframe["interpolation"] = "smooth",
  ) => {
    const time = Math.max(0, Math.min(this.state.duration, requestedTime));
    const camera = this.state.background.scene.camera;
    const keys = (this.state.background.scene.keyframes ?? []).map((keyframe) => ({
      ...keyframe,
      easing: keyframe.easing ? { ...keyframe.easing } : undefined,
    }));
    const values: Array<[string, number]> = [
      ["camera.position.0", camera.position[0]],
      ["camera.position.1", camera.position[1]],
      ["camera.position.2", camera.position[2]],
      ["camera.target.0", camera.target[0]],
      ["camera.target.1", camera.target[1]],
      ["camera.target.2", camera.target[2]],
      ["camera.near", camera.near],
      ["camera.far", camera.far],
      ["camera.fov", camera.fov],
      ["camera.zoom", camera.zoom],
      ["camera.orthographicHeight", camera.orthographicHeight],
    ];
    const tolerance = 0.5 / this.state.fps;
    const keyframes: SceneKeyframe[] = [...keys];
    for (const [property, fallback] of values) {
      const value = evaluateSceneNumber(keys, property, time, fallback);
      const existingIndex = keyframes.findIndex(
        (keyframe) => keyframe.property === property && Math.abs(keyframe.time - time) <= tolerance,
      );
      if (existingIndex >= 0) keyframes[existingIndex] = { ...keyframes[existingIndex], time, value, interpolation };
      else keyframes.push({ id: crypto.randomUUID(), property, time, value, interpolation });
    }
    keyframes.sort((a, b) => a.time - b.time || a.property.localeCompare(b.property));
    this.updateSceneSettings({ keyframes });
    const selectedCameraKeyframeIds = keyframes
      .filter((keyframe) => keyframe.property.startsWith("camera.") && Math.abs(keyframe.time - time) <= tolerance)
      .map((keyframe) => keyframe.id);
    this.selectCameraKeyframes(selectedCameraKeyframeIds);
    this.setTime(time);
    this.schedulePersistence();
  };
  updateCameraKeyframes = (ids: readonly string[], patch: Partial<Pick<SceneKeyframe, "interpolation" | "easing">>) => {
    const selected = new Set(ids);
    this.updateSceneSettings({
      keyframes: (this.state.background.scene.keyframes ?? []).map((keyframe) =>
        selected.has(keyframe.id) ? { ...keyframe, ...patch } : keyframe,
      ),
    });
    this.schedulePersistence();
  };
  moveCameraKeyframes = (ids: readonly string[], requestedTime: number) => {
    const time = Math.max(0, Math.min(this.state.duration, requestedTime));
    const selected = new Set(ids);
    this.updateSceneSettings({
      keyframes: (this.state.background.scene.keyframes ?? [])
        .map((keyframe) => (selected.has(keyframe.id) ? { ...keyframe, time } : keyframe))
        .sort((a, b) => a.time - b.time || a.property.localeCompare(b.property)),
    });
    this.setTime(time);
    this.schedulePersistence();
  };
  removeCameraKeyframes = (ids: readonly string[]) => {
    const selected = new Set(ids);
    this.updateSceneSettings({
      keyframes: (this.state.background.scene.keyframes ?? []).filter((keyframe) => !selected.has(keyframe.id)),
    });
    this.selectCameraKeyframes([]);
    this.schedulePersistence();
  };
  openContextMenu = (menu: ContextMenuState) => this.update({ contextMenu: menu });
  closeContextMenu = () => this.update({ contextMenu: null });
  startPreviewCrop = (id: string) => {
    const clip = this.state.clips.find((item) => item.id === id);
    const asset = clip?.assetId ? this.state.assets.find((item) => item.id === clip.assetId) : undefined;
    if (
      !clip ||
      clip.kind !== "video" ||
      clip.locked ||
      !asset?.width ||
      !asset.height ||
      (asset.kind !== "video" && asset.kind !== "image")
    )
      return;
    const actions = resolveClipPropertyActions(clip);
    const needsCropAction = !actions.some((action) => action.kind === "crop");
    const nextClip = needsCropAction
      ? {
          ...clip,
          ...resetPatchForClipAction("crop"),
          propertyActions: [...actions, { id: crypto.randomUUID(), kind: "crop" as const }],
        }
      : clip;
    this.update({
      ...(needsCropAction ? { clips: this.state.clips.map((item) => (item.id === id ? nextClip : item)) } : {}),
      selectedClipId: id,
      selectedClipIds: [id],
      selectedCameraKeyframeIds: [],
      selectedAssetId: clip.assetId ?? null,
      backgroundSelected: false,
      previewClipTabs: this.state.previewClipTabs.includes(id)
        ? this.state.previewClipTabs
        : [...this.state.previewClipTabs, id],
      activePreviewClipId: id,
      previewCropClipId: id,
      contextMenu: null,
    });
    if (needsCropAction) {
      this.invalidatePreviewCache();
      this.schedulePersistence();
    }
    this.renderPreview(false);
  };
  finishPreviewCrop = () => {
    this.update({ previewCropClipId: null });
    this.finishPreviewInteraction();
  };
  resetPreviewCrop = (id: string) => {
    const clip = this.state.clips.find((item) => item.id === id);
    if (!clip || clip.locked) return;
    const cropProperties = new Set<string>(["cropLeft", "cropRight", "cropTop", "cropBottom"]);
    this.update({
      clips: this.state.clips.map((item) =>
        item.id === id
          ? {
              ...item,
              cropLeft: 0,
              cropRight: 0,
              cropTop: 0,
              cropBottom: 0,
              keyframes: item.keyframes?.filter((keyframe) => !cropProperties.has(keyframe.property)),
            }
          : item,
      ),
    });
    this.finishPreviewInteraction();
  };
  setLeftPanelTab = (tab: EditorState["leftPanelTab"]) => this.update({ leftPanelTab: tab });
  renameProject = (projectName: string) => this.update({ projectName });
  updateSequenceSettings = (patch: { fps?: number; duration?: number }) => {
    const fps = Math.max(1, Math.min(240, Math.round(patch.fps ?? this.state.fps)));
    const contentEnd = this.state.clips.length
      ? Math.max(...this.state.clips.map((clip) => clip.start + clip.duration))
      : 1 / fps;
    const duration = Math.max(
      contentEnd,
      1 / fps,
      Number.isFinite(patch.duration) ? patch.duration! : this.state.duration,
    );
    this.update({ fps, duration, currentTime: Math.min(this.state.currentTime, duration) });
    this.schedulePersistence();
    this.renderPreview(false);
  };
  updateSettings = (patch: Partial<EditorSettings>) => {
    const previous = this.state.settings;
    const next: EditorSettings = {
      ...previous,
      ...patch,
      ramPreviewMaxBytes: Math.max(
        32 * MiB,
        Math.min(2_048 * MiB, Math.round((patch.ramPreviewMaxBytes ?? previous.ramPreviewMaxBytes) / MiB) * MiB),
      ),
      audioChannels:
        patch.audioChannels === "mono" ? "mono" : patch.audioChannels === "stereo" ? "stereo" : previous.audioChannels,
    };
    const previewChanged =
      next.ramPreviewEnabled !== previous.ramPreviewEnabled || next.ramPreviewMaxBytes !== previous.ramPreviewMaxBytes;
    this.update({
      settings: next,
      cache: previewChanged
        ? {
            ...this.state.cache,
            maxBytes: next.ramPreviewMaxBytes,
            ...(next.ramPreviewEnabled ? {} : { usedBytes: 0, entries: 0 }),
          }
        : this.state.cache,
      ...(next.ramPreviewEnabled ? {} : { previewSource: "realtime" as const }),
    });
    try {
      localStorage.setItem("gfxutl:settings", JSON.stringify(next));
    } catch {
      /* Storage may be blocked. */
    }
    if (previewChanged) {
      this.engine.configurePreviewCache(next.ramPreviewEnabled, next.ramPreviewMaxBytes);
      this.renderPreview(false);
    }
    if (next.audioChannels !== previous.audioChannels && this.state.playing) this.audio.syncAudioPlayback(true, true);
  };
  updateExportSettings = (patch: Partial<ExportSettings>) => {
    let next = { ...this.state.exportSettings, ...patch };
    next.width = Math.max(2, Math.min(7680, Math.floor(next.width / 2) * 2));
    next.height = Math.max(2, Math.min(4320, Math.floor(next.height / 2) * 2));
    next.startTime = Number.isFinite(next.startTime)
      ? Math.max(0, next.startTime)
      : this.state.exportSettings.startTime;
    const requestedDuration =
      patch.endTime !== undefined && Number.isFinite(patch.endTime)
        ? Math.max(1 / this.state.fps, patch.endTime, ...this.state.clips.map((clip) => clip.start + clip.duration))
        : this.state.duration;
    next = alignExportRangeToSequence(next, requestedDuration);
    if (patch.format === "mp4" || patch.format === "mov" || patch.format === "cmaf") {
      if (!["avc", "hevc", "av1"].includes(next.videoCodec)) next.videoCodec = "avc";
      if (!["aac", "opus", "none"].includes(next.audioCodec)) next.audioCodec = "aac";
    } else if (patch.format === "webm") {
      if (!["vp8", "vp9", "av1"].includes(next.videoCodec)) next.videoCodec = "vp9";
      if (!["opus", "vorbis", "none"].includes(next.audioCodec)) next.audioCodec = "opus";
    }
    this.update({
      exportSettings: next,
      ...(requestedDuration === this.state.duration
        ? {}
        : { duration: requestedDuration, currentTime: Math.min(this.state.currentTime, requestedDuration) }),
    });
  };

  getMediaThumbnail = async (
    assetId: string,
    time = 0,
    timeline?: { width: number; height: number },
    signal?: AbortSignal,
  ) => {
    const generation = this.projectGeneration;
    const cachedAsset = this.state.assets.find((item) => item.id === assetId);
    if (
      !timeline &&
      cachedAsset?.kind === "audio" &&
      cachedAsset.waveformVersion === AUDIO_WAVEFORM_VERSION &&
      cachedAsset.waveformPeaks?.length
    )
      return { peaks: cachedAsset.waveformPeaks };
    await this.ensureAssetRuntime(assetId);
    if (generation !== this.projectGeneration || signal?.aborted)
      throw new DOMException("Thumbnail canceled", "AbortError");
    const thumbnail = await this.engine.getMediaThumbnail(assetId, time, timeline, signal);
    if (thumbnail.peaks?.length) {
      const asset = this.state.assets.find((item) => item.id === assetId);
      if (asset && asset.waveformPeaks !== thumbnail.peaks) {
        this.updateRuntime({
          assets: this.state.assets.map((item) =>
            item.id === assetId
              ? { ...item, waveformPeaks: thumbnail.peaks, waveformVersion: AUDIO_WAVEFORM_VERSION }
              : item,
          ),
        });
        this.schedulePersistence();
      }
    }
    return thumbnail;
  };
  prepareMediaPreview = async (file: File, previewId: string, handle?: FileSystemFileHandle) => {
    const info = await this.engine.inspectMedia(file, previewId, handle);
    this.runtimeReadyAssetIds.add(previewId);
    return info;
  };
  releaseMediaPreview = (previewId: string) => {
    this.runtimeReadyAssetIds.delete(previewId);
    this.runtimeAssetLoads.delete(previewId);
    this.engine.releaseMedia(previewId);
  };
  pickPreview = async (ndcX: number, ndcY: number, coalesce = false) =>
    (await this.engine.pick(ndcX, ndcY, coalesce)).clipId;
  pickPreviewTarget = (ndcX: number, ndcY: number, coalesce = false) => this.engine.pick(ndcX, ndcY, coalesce);
  moveInspectorCamera = (operation: "orbit" | "pan" | "walk" | "dolly", deltaX: number, deltaY: number) =>
    this.engine.moveInspectorCamera(operation, deltaX, deltaY);
  moveCameraAtPlayhead = (
    operation: "orbit" | "pan" | "dolly",
    deltaX: number,
    deltaY: number,
    viewportHeight: number,
  ) => {
    if (this.state.playing || (!deltaX && !deltaY) || !Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;
    const time = this.state.currentTime;
    const scene = this.state.background.scene;
    const camera = transformCamera(evaluateCameraAtTime(scene, time), operation, deltaX, deltaY, viewportHeight);
    this.writeCameraAtTime(camera, time);
  };
  beginCameraHandleInteraction = (handle: CameraHandleKind, ndcX: number, ndcY: number) => {
    const generation = ++this.cameraHandleDragGeneration;
    this.cameraHandleDragTime = this.state.currentTime;
    this.cameraHandleDragQueue = this.cameraHandleDragQueue
      .then(() => this.engine.cameraHandleDrag("start", ndcX, ndcY, handle))
      .then(() => {
        if (generation !== this.cameraHandleDragGeneration) return;
      });
  };
  moveCameraHandleInteraction = (ndcX: number, ndcY: number) => {
    const generation = this.cameraHandleDragGeneration;
    const time = this.cameraHandleDragTime;
    this.cameraHandleDragQueue = this.cameraHandleDragQueue.then(async () => {
      const transform = await this.engine.cameraHandleDrag("move", ndcX, ndcY);
      if (!transform || generation !== this.cameraHandleDragGeneration) return;
      const camera = evaluateCameraAtTime(this.state.background.scene, time);
      this.writeCameraAtTime({ ...camera, position: transform.position, target: transform.target }, time);
    });
  };
  finishCameraHandleInteraction = (ndcX: number, ndcY: number, applyTransform = true) => {
    const generation = this.cameraHandleDragGeneration;
    const time = this.cameraHandleDragTime;
    this.cameraHandleDragQueue = this.cameraHandleDragQueue.then(async () => {
      const transform = await this.engine.cameraHandleDrag("end", ndcX, ndcY);
      if (generation !== this.cameraHandleDragGeneration) return;
      if (transform && applyTransform) {
        const camera = evaluateCameraAtTime(this.state.background.scene, time);
        this.writeCameraAtTime({ ...camera, position: transform.position, target: transform.target }, time);
      }
      if (applyTransform) this.finishCameraInteraction();
    });
  };
  private writeCameraAtTime(camera: CameraSettings, time: number) {
    const scene = this.state.background.scene;
    const keyframes = (scene.keyframes ?? []).map((keyframe) => ({
      ...keyframe,
      easing: keyframe.easing ? { ...keyframe.easing } : undefined,
    }));
    const tolerance = 0.5 / this.state.fps;
    const selectedCameraKeyframeIds: string[] = [];
    for (const [property, value] of cameraKeyframeValues(camera)) {
      const existingIndex = keyframes.findIndex(
        (keyframe) => keyframe.property === property && Math.abs(keyframe.time - time) <= tolerance,
      );
      if (existingIndex >= 0) {
        keyframes[existingIndex] = { ...keyframes[existingIndex], time, value };
        selectedCameraKeyframeIds.push(keyframes[existingIndex].id);
      } else {
        const keyframe = {
          id: crypto.randomUUID(),
          property,
          time,
          value,
          interpolation: "smooth" as const,
          easing: undefined,
        };
        keyframes.push(keyframe);
        selectedCameraKeyframeIds.push(keyframe.id);
      }
    }
    keyframes.sort((left, right) => left.time - right.time || left.property.localeCompare(right.property));
    this.update({
      background: { ...this.state.background, scene: { ...scene, keyframes } },
      selectedCameraKeyframeIds,
      selectedClipId: null,
      selectedClipIds: [],
      selectedAssetId: null,
      backgroundSelected: false,
    });
    this.renderPreview(false);
  }
  finishCameraInteraction = () => {
    this.invalidatePreviewCache();
    this.schedulePersistence();
    this.renderPreview(false);
  };
  setPreviewTransformHandles = (clipId?: string) => this.engine.setTransformHandles(clipId);
  setCameraHandles = (visible: boolean) => this.engine.setCameraHandles(visible);

  setLayout = (patch: Partial<EditorLayout>, persist = false) => {
    const layout = { ...this.state.layout, ...patch };
    this.update({ layout });
    if (persist) {
      try {
        localStorage.setItem("gfxutl:layout", JSON.stringify(layout));
      } catch {
        /* Storage may be blocked. */
      }
    }
  };

  resetLayout = (key?: keyof EditorLayout) => {
    const layout = key ? { ...this.state.layout, [key]: defaultLayout[key] } : defaultLayout;
    this.update({ layout });
    try {
      localStorage.setItem("gfxutl:layout", JSON.stringify(layout));
    } catch {
      /* Storage may be blocked. */
    }
  };

  moveClip = (id: string, start: number, y: number) => {
    const anchor = this.state.clips.find((clip) => clip.id === id);
    if (!anchor || anchor.locked) return;
    const selectedIds = this.state.selectedClipIds.includes(id) ? this.state.selectedClipIds : [id];
    const movingIds = timelineGroupDescendants(this.state.clips, selectedIds);
    for (const clip of this.state.clips) if (clip.locked) movingIds.delete(clip.id);
    if (!movingIds.size) return;
    const deltaStart = Math.max(0, start) - anchor.start;
    const deltaY = Math.max(0, y) - anchor.y;
    const minimumStart = Math.min(
      ...this.state.clips.filter((clip) => movingIds.has(clip.id)).map((clip) => clip.start),
    );
    const minimumY = Math.min(...this.state.clips.filter((clip) => movingIds.has(clip.id)).map((clip) => clip.y));
    const safeDeltaStart = Math.max(deltaStart, -minimumStart);
    const safeDeltaY = Math.max(deltaY, -minimumY);
    const proposed = this.state.clips.map((clip) => {
      if (!movingIds.has(clip.id)) return clip;
      const nextStart = clip.start + safeDeltaStart;
      const nextY = clip.y + safeDeltaY;
      return { ...clip, start: nextStart, y: nextY };
    });
    if (hasGroupBoundaryCrossing(proposed)) return;
    const clips = assignTimelineGroups(proposed);
    this.commitEdit({ clips, selectedClipId: id, selectedClipIds: selectedIds });
    if (this.state.playing) this.audio.syncAudioPlayback(true, true);
  };

  nudgeSelectedClips = (frames: number) => {
    const selectedIds = this.state.selectedClipIds.length
      ? this.state.selectedClipIds
      : this.state.selectedClipId
        ? [this.state.selectedClipId]
        : [];
    if (!selectedIds.length || !frames) return;
    const movingIds = timelineGroupDescendants(this.state.clips, selectedIds);
    const selected = this.state.clips.filter((clip) => movingIds.has(clip.id) && !clip.locked);
    if (!selected.length) return;
    const requestedDelta = frames / this.state.fps;
    const safeDelta = Math.max(requestedDelta, -Math.min(...selected.map((clip) => clip.start)));
    if (!safeDelta) return;
    const proposed = this.state.clips.map((clip) => {
      if (!movingIds.has(clip.id) || clip.locked) return clip;
      const start = Math.max(0, clip.start + safeDelta);
      return { ...clip, start };
    });
    if (hasGroupBoundaryCrossing(proposed)) return;
    const clips = assignTimelineGroups(proposed);
    this.commitEdit({ clips });
    if (this.state.playing) this.audio.syncAudioPlayback(true, true);
  };

  resizeStaticClip = (
    id: string,
    start: number,
    duration: number,
    keyframeOrigin?: { duration: number; keyframes?: ClipKeyframe[] },
  ) => {
    const clip = this.state.clips.find((item) => item.id === id);
    if (!clip || clip.locked) return;
    const asset = clip.assetId ? this.state.assets.find((item) => item.id === clip.assetId) : undefined;
    const isTimedMedia = asset?.kind === "video" || asset?.kind === "audio";
    const minimumDuration = 1 / this.state.fps;
    const requestedStart = Math.max(0, start);
    const oldEnd = clip.start + clip.duration;
    const requestedEnd = requestedStart + Math.max(minimumDuration, duration);
    const isLeftTrim =
      Math.abs(requestedEnd - oldEnd) < minimumDuration / 2 &&
      Math.abs(requestedStart - clip.start) >= minimumDuration / 2;
    const speed = playbackSpeed(clip.speed);
    let nextStart = requestedStart;
    let nextOffset = clip.offset;
    if (isLeftTrim && isTimedMedia) {
      const delta = requestedStart - clip.start;
      nextOffset = Math.max(0, clip.offset + delta * speed);
      // A left trim cannot expose media before source time zero.
      if (nextOffset === 0 && clip.offset + delta * speed < 0) nextStart = clip.start - clip.offset / speed;
    }
    let nextDuration = Math.max(minimumDuration, isLeftTrim ? oldEnd - nextStart : duration);
    if (isTimedMedia && asset.duration > 0) {
      nextDuration = Math.min(nextDuration, Math.max(minimumDuration, (asset.duration - nextOffset) / speed));
    }
    const keyframeSource = keyframeOrigin?.keyframes ?? clip.keyframes;
    const keyframeSourceDuration = keyframeOrigin?.duration ?? clip.duration;
    const nextKeyframes = shouldScaleTimelineKeyframesWithDuration(clip, asset)
      ? scaleTimelineKeyframeTimes(keyframeSource, keyframeSourceDuration, nextDuration)
      : clip.keyframes;
    const proposed = this.state.clips.map((item) =>
      item.id === id
        ? {
            ...item,
            start: nextStart,
            duration: nextDuration,
            offset: nextOffset,
            keyframes: nextKeyframes,
          }
        : item,
    );
    if (hasGroupBoundaryCrossing(proposed)) return;
    this.commitEdit({
      clips: assignTimelineGroups(proposed),
    });
    if (this.state.playing) this.audio.syncAudioPlayback(true, true);
  };

  resizeTimelineGroup = (id: string, start: number, y: number, duration: number, height: number) => {
    const group = this.state.clips.find((clip) => clip.id === id && clip.kind === "group");
    if (!group || group.locked) return;
    const nextStart = Math.max(0, start);
    const nextY = Math.max(0, y);
    const nextDuration = Math.max(1 / this.state.fps, duration);
    const nextHeight = Math.max(MIN_GROUP_HEIGHT, height);
    const proposed = this.state.clips.map((clip) =>
      clip.id === id ? { ...clip, start: nextStart, y: nextY, duration: nextDuration, groupHeight: nextHeight } : clip,
    );
    if (hasGroupBoundaryCrossing(proposed)) return;
    this.update({
      clips: assignTimelineGroups(proposed),
    });
    this.schedulePersistence();
  };

  translatePreviewClip = (id: string, deltaX: number, deltaY: number, transient = false) => {
    if (!deltaX && !deltaY) return;
    const clip = this.state.clips.find((item) => item.id === id);
    if (!clip || clip.kind === "audio" || clip.locked) return;
    const clips = this.state.clips.map((item) =>
      item.id === id
        ? {
            ...item,
            positionX: (item.positionX ?? 0) + deltaX,
            positionY: (item.positionY ?? 0) + deltaY,
            keyframes: item.keyframes?.map((keyframe) =>
              keyframe.property === "positionX"
                ? { ...keyframe, value: keyframe.value + deltaX }
                : keyframe.property === "positionY"
                  ? { ...keyframe, value: keyframe.value + deltaY }
                  : keyframe,
            ),
          }
        : item,
    );
    this.update({ clips });
    if (!transient) {
      this.invalidatePreviewCache();
      this.schedulePersistence();
    }
    this.renderPreview(false);
  };

  finishPreviewInteraction = () => {
    this.invalidatePreviewCache();
    this.schedulePersistence();
    this.renderPreview(false);
  };

  arrangePreviewSelection = (placement: "front" | "forward" | "backward" | "back") => {
    const selected = new Set(this.state.selectedClipIds);
    const visualClips = orderedVisualClips(this.state.clips).filter((clip) => clip.kind !== "audio");
    const selectedClips = visualClips.filter((clip) => selected.has(clip.id));
    const otherClips = visualClips.filter((clip) => !selected.has(clip.id));
    if (!selectedClips.length || !otherClips.length) {
      this.closeContextMenu();
      return;
    }
    const selectedVisualIds = new Set(selectedClips.map((clip) => clip.id));
    const selectedDepths = selectedClips.map((clip) => clip.positionZ ?? 0);
    const otherDepths = otherClips.map((clip) => clip.positionZ ?? 0);
    const selectedBack = Math.min(...selectedDepths);
    const selectedFront = Math.max(...selectedDepths);
    const otherBack = Math.min(...otherDepths);
    const otherFront = Math.max(...otherDepths);
    let delta = 0;
    if (placement === "front") {
      if (selectedBack <= otherFront) delta = otherFront - selectedBack + 1;
    } else if (placement === "back") {
      if (selectedFront >= otherBack) delta = otherBack - selectedFront - 1;
    } else if (placement === "forward") {
      const nextDepth = otherDepths.filter((depth) => depth >= selectedFront).sort((a, b) => a - b)[0];
      if (nextDepth !== undefined) delta = nextDepth - selectedFront + 1;
    } else {
      const previousDepth = otherDepths.filter((depth) => depth <= selectedBack).sort((a, b) => b - a)[0];
      if (previousDepth !== undefined) delta = previousDepth - selectedBack - 1;
    }
    if (delta === 0) {
      this.closeContextMenu();
      return;
    }
    this.commitEdit({
      clips: this.state.clips.map((clip) =>
        selectedVisualIds.has(clip.id) ? { ...clip, positionZ: (clip.positionZ ?? 0) + delta } : clip,
      ),
      contextMenu: null,
    });
  };

  centerPreviewSelection = (axis: "both" | "vertical" | "horizontal") => {
    const selected = new Set(this.state.selectedClipIds);
    const centerX = axis === "both" || axis === "horizontal";
    const centerY = axis === "both" || axis === "vertical";
    let changed = false;
    const clips = this.state.clips.map((clip) => {
      if (!selected.has(clip.id) || clip.kind === "audio" || clip.kind === "group") return clip;
      const deltaX = centerX ? -evaluateClipNumber(clip, "positionX", this.state.currentTime, clip.positionX ?? 0) : 0;
      const deltaY = centerY ? -evaluateClipNumber(clip, "positionY", this.state.currentTime, clip.positionY ?? 0) : 0;
      if (!deltaX && !deltaY) return clip;
      changed = true;
      return {
        ...clip,
        positionX: (clip.positionX ?? 0) + deltaX,
        positionY: (clip.positionY ?? 0) + deltaY,
        keyframes: clip.keyframes?.map((keyframe) =>
          keyframe.property === "positionX" && centerX
            ? { ...keyframe, value: keyframe.value + deltaX }
            : keyframe.property === "positionY" && centerY
              ? { ...keyframe, value: keyframe.value + deltaY }
              : keyframe,
        ),
      };
    });
    if (!changed) {
      this.closeContextMenu();
      return;
    }
    this.commitEdit({ clips, contextMenu: null });
  };

  /** Render the in-place editor's draft without adding keystrokes to project history. */
  previewText = (id: string, text: string) => {
    const clip = this.state.clips.find((item) => item.id === id);
    if (!clip || clip.kind !== "title" || clip.textMode !== "2d" || clip.locked) return;
    if (this.previewTextDraft?.clipId === id && this.previewTextDraft.text === text) return;
    const original =
      this.previewTextDraft?.clipId === id
        ? this.previewTextDraft
        : { originalText: clip.text, originalName: clip.name };
    this.previewTextDraft = {
      clipId: id,
      text,
      originalText: original.originalText,
      originalName: original.originalName,
    };
    this.renderClipSource = null;
    this.renderPreview(false);
  };

  previewTextCaret = (id: string, offset: number, visible: boolean) => {
    const clip = this.state.clips.find((item) => item.id === id);
    if (!clip || clip.kind !== "title" || clip.textMode !== "2d" || clip.locked) return;
    this.previewTextCaretClipId = id;
    this.engine.setTextCaret(id, Math.max(0, offset), visible);
  };

  finishPreviewTextEdit = (id: string, commit: boolean) => {
    if (this.previewTextCaretClipId === id) {
      this.previewTextCaretClipId = undefined;
      this.engine.setTextCaret(undefined, 0, false);
    }
    const draft = this.previewTextDraft;
    if (!draft || draft.clipId !== id) return;
    this.previewTextDraft = undefined;
    this.renderClipSource = null;
    const clip = this.state.clips.find((item) => item.id === id);
    if (
      commit &&
      clip?.kind === "title" &&
      clip.textMode === "2d" &&
      !clip.locked &&
      clip.text === draft.originalText &&
      clip.name === draft.originalName &&
      draft.text !== (clip.text ?? clip.name)
    ) {
      this.lastHistorySignature = "";
      this.updateClip(id, { text: draft.text, name: draft.text.split("\n")[0].slice(0, 36) || "2D Text" });
      this.lastHistorySignature = "";
    } else {
      this.renderPreview(false);
    }
  };

  updateClip = (id: string, patch: Partial<import("../domain/editor-types").TimelineClip>) => {
    const current = this.state.clips.find((clip) => clip.id === id);
    if (!current) return;
    const stateOnly = Object.keys(patch).every(
      (key) => key === "locked" || key === "muted" || key === "solo" || key === "visible",
    );
    if (current.locked && !stateOnly) return;
    if (this.state.settings.autoKeyEnabled) {
      const localTime = Math.max(0, Math.min(current.duration, this.state.currentTime - current.start));
      const tolerance = 0.5 / this.state.fps;
      const autoKeyProperties = new Set([
        "positionX",
        "positionY",
        "positionZ",
        "scale",
        "scaleX",
        "scaleY",
        "rotation",
        "rotationX",
        "rotationY",
        "opacity",
        "cropLeft",
        "cropRight",
        "cropTop",
        "cropBottom",
        "volume",
        "pan",
        "speed",
        "fontSize",
        "letterSpacing",
        "textDepth",
        "textOutlineWidth",
        "instanceCount",
        "instanceSpacing",
      ]);
      const numeric = Object.entries(patch).filter(
        ([key, value]) => autoKeyProperties.has(key) && typeof value === "number",
      ) as Array<[KeyframeProperty, number]>;
      if (numeric.length) {
        const keyframes = [...(current.keyframes ?? [])];
        for (const [property, value] of numeric) {
          const index = keyframes.findIndex(
            (keyframe) => keyframe.property === property && Math.abs(keyframe.time - localTime) <= tolerance,
          );
          if (index >= 0) keyframes[index] = { ...keyframes[index], time: localTime, value };
          else keyframes.push({ id: crypto.randomUUID(), property, time: localTime, value, interpolation: "smooth" });
        }
        patch = { ...patch, keyframes: keyframes.sort((a, b) => a.time - b.time) };
      }
    }
    let proposed = this.state.clips.map((clip) => (clip.id === id ? { ...clip, ...patch } : clip));
    if (
      patch.speed !== undefined &&
      current.kind !== "title" &&
      current.kind !== "object" &&
      (patch.ripple ?? current.ripple ?? true)
    ) {
      const oldSpeed = Math.max(1, current.speed ?? 100);
      const newSpeed = Math.max(1, patch.speed);
      const duration = Math.max(1 / this.state.fps, (current.duration * oldSpeed) / newSpeed);
      const delta = duration - current.duration;
      const oldEnd = current.start + current.duration;
      const currentBottom = current.y + 46;
      proposed = proposed.map((clip) => {
        if (clip.id === id) return { ...clip, duration, ripple: true };
        const verticallyRelated = clip.y < currentBottom && clip.y + (clip.groupHeight ?? 46) > current.y;
        return verticallyRelated && clip.start >= oldEnd - 0.5 / this.state.fps
          ? { ...clip, start: Math.max(0, clip.start + delta) }
          : clip;
      });
    }
    const timelineGeometryChanged = Object.keys(patch).some((key) =>
      ["start", "duration", "y", "kind", "groupHeight", "groupId", "speed"].includes(key),
    );
    if (timelineGeometryChanged) {
      if (hasGroupBoundaryCrossing(proposed)) return;
      proposed = assignTimelineGroups(proposed);
    }
    const preserveMediaPlan =
      this.mediaPlanClipSource === this.state.clips &&
      Object.keys(patch).every((key) => !["id", "assetId", "start", "duration", "speed"].includes(key));
    this.update({ clips: proposed });
    if (preserveMediaPlan) this.mediaPlanClipSource = proposed;
    this.invalidatePreviewCache();
    this.schedulePersistence();
    this.renderPreview(false);
    if (this.state.playing)
      this.audio.syncAudioPlayback(
        true,
        "start" in patch || "duration" in patch || "offset" in patch || "speed" in patch,
      );
  };

  updateAudioProcessing = (id: string, patch: Partial<AudioProcessingSpec>) => {
    const clip = this.state.clips.find((item) => item.id === id);
    if (!clip) return;
    this.updateClip(id, { audioProcessing: { ...resolveAudioProcessing(clip.audioProcessing), ...patch } });
    if (this.state.playing && "reverbDecay" in patch) this.audio.syncAudioPlayback(true, true);
  };

  addClipPropertyAction = (id: string, kind: ClipPropertyActionKind) => {
    const clip = this.state.clips.find((item) => item.id === id);
    if (!clip || !applicableClipActionKinds(clip).includes(kind)) return;
    const actions = resolveClipPropertyActions(clip);
    if (actions.some((action) => action.kind === kind)) return;
    this.updateClip(id, {
      ...resetPatchForClipAction(kind),
      ...(kind === "colorGrading" ? { colorGrading: resolveColorGrading() } : {}),
      propertyActions: [...actions, { id: crypto.randomUUID(), kind }],
    });
  };

  removeClipPropertyAction = (id: string, actionId: string) => {
    const clip = this.state.clips.find((item) => item.id === id);
    if (!clip) return;
    const actions = resolveClipPropertyActions(clip);
    const action = actions.find((item) => item.id === actionId);
    if (!action) return;
    this.updateClip(id, {
      ...resetPatchForClipAction(action.kind),
      ...(action.kind === "colorGrading"
        ? { keyframes: (clip.keyframes ?? []).filter((keyframe) => !keyframe.property.startsWith("colorGrading.")) }
        : {}),
      ...(action.kind === "effects"
        ? { keyframes: (clip.keyframes ?? []).filter((keyframe) => !keyframe.property.startsWith("effect.")) }
        : {}),
      propertyActions: actions.filter((item) => item.id !== actionId),
    });
  };

  moveClipPropertyAction = (id: string, actionId: string, direction: -1 | 1) => {
    const clip = this.state.clips.find((item) => item.id === id);
    if (!clip) return;
    const actions = resolveClipPropertyActions(clip);
    const index = actions.findIndex((item) => item.id === actionId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= actions.length) return;
    [actions[index], actions[target]] = [actions[target], actions[index]];
    this.updateClip(id, { propertyActions: actions });
  };

  private removeClipIds(ids: ReadonlySet<string>) {
    ids = new Set([...ids].filter((id) => !this.state.clips.find((clip) => clip.id === id)?.locked));
    if (!ids.size) return;
    const selectedClipIds = this.state.selectedClipIds.filter((item) => !ids.has(item));
    const clips = assignTimelineGroups(
      this.state.clips
        .filter((clip) => !ids.has(clip.id))
        .map((clip) => (clip.parentId && ids.has(clip.parentId) ? { ...clip, parentId: undefined } : clip)),
    );
    const selectedClipId =
      this.state.selectedClipId && ids.has(this.state.selectedClipId)
        ? (selectedClipIds.at(-1) ?? null)
        : this.state.selectedClipId;
    this.commitEdit({
      clips,
      selectedClipId,
      selectedClipIds,
      selectedAssetId: clips.find((clip) => clip.id === selectedClipId)?.assetId ?? null,
      previewClipTabs: this.state.previewClipTabs.filter((clipId) => !ids.has(clipId)),
      activePreviewClipId:
        this.state.activePreviewClipId && ids.has(this.state.activePreviewClipId)
          ? null
          : this.state.activePreviewClipId,
      previewCropClipId:
        this.state.previewCropClipId && ids.has(this.state.previewCropClipId) ? null : this.state.previewCropClipId,
    });
    if (this.state.playing) this.audio.syncAudioPlayback(true, true);
  }

  removeClip = (id: string) => {
    this.removeClipIds(timelineGroupDescendants(this.state.clips, [id]));
  };

  removeSelection = () => {
    const selected = this.state.selectedClipIds.length
      ? this.state.selectedClipIds
      : this.state.selectedClipId
        ? [this.state.selectedClipId]
        : [];
    this.removeClipIds(timelineGroupDescendants(this.state.clips, selected));
  };

  selectAllClips = () => {
    const ids = this.state.clips.map((clip) => clip.id);
    this.selectClips(ids);
  };

  private duplicateClips = (sourceIds: ReadonlySet<string>, startOffset: number, yOffset: number) => {
    const sources = this.state.clips.filter((clip) => sourceIds.has(clip.id));
    if (!sources.length) return new Map<string, string>();
    const idMap = new Map(sources.map((source) => [source.id, crypto.randomUUID()]));
    const copies = sources.map((source) => {
      const id = idMap.get(source.id)!;
      const copy = structuredClone(source);
      const effectIdMap = new Map((copy.effects ?? []).map((effect) => [effect.id, crypto.randomUUID()]));
      return {
        ...copy,
        id,
        name: `${source.name} ${t("のコピー")}`,
        start: source.start + startOffset,
        y: source.y + yOffset,
        geometry: source.geometry ? { ...copy.geometry!, id: `${id}:geometry` } : undefined,
        groupId: source.groupId ? idMap.get(source.groupId) : undefined,
        parentId: source.parentId ? (idMap.get(source.parentId) ?? source.parentId) : undefined,
        propertyActions: copy.propertyActions?.map((action) => ({ ...action, id: crypto.randomUUID() })),
        effects: copy.effects?.map((effect) => ({ ...effect, id: effectIdMap.get(effect.id)! })),
        masks: copy.masks?.map((mask) => ({ ...mask, id: crypto.randomUUID() })),
        keyframes: copy.keyframes?.map((keyframe) => {
          const match = keyframe.property.match(/^effect\.([^.]+)\.(.+)$/);
          const mappedEffectId = match ? effectIdMap.get(match[1]) : undefined;
          return {
            ...keyframe,
            id: crypto.randomUUID(),
            property: mappedEffectId
              ? (`effect.${mappedEffectId}.${match![2]}` as KeyframeProperty)
              : keyframe.property,
          };
        }),
      } satisfies TimelineClip;
    });
    const clips = assignTimelineGroups([...this.state.clips, ...copies]);
    this.commitEdit({
      clips,
      selectedClipId: copies.at(-1)?.id ?? null,
      selectedClipIds: copies.map((clip) => clip.id),
    });
    return idMap;
  };

  duplicateSelection = () => {
    const sourceIds = timelineGroupDescendants(
      this.state.clips,
      this.state.selectedClipIds.length
        ? this.state.selectedClipIds
        : this.state.selectedClipId
          ? [this.state.selectedClipId]
          : [],
    );
    this.duplicateClips(sourceIds, 1 / this.state.fps, 12);
  };

  duplicateSelectionForDrag = (id: string) => {
    const sourceIds = timelineGroupDescendants(
      this.state.clips,
      this.state.selectedClipIds.includes(id) ? this.state.selectedClipIds : [id],
    );
    return this.duplicateClips(sourceIds, 0, 0).get(id) ?? null;
  };

  private addTextObjectWithMode = (
    textMode: "2d" | "3d",
    placement?: Partial<Pick<ContextMenuState, "time" | "timelineY" | "positionX" | "positionY">>,
  ) => {
    const id = crypto.randomUUID();
    const start = this.snapTime(placement?.time ?? this.state.currentTime);
    const stagger = this.objectStagger(start, placement?.positionX ?? 0, placement?.positionY ?? 0);
    const is2D = textMode === "2d";
    const clip: TimelineClip = {
      id,
      name: `${textMode.toUpperCase()} Text`,
      text: "Text",
      textMode,
      kind: "title",
      color: is2D ? "#5f8fb5" : "#9169b6",
      start,
      y: Math.max(0, placement?.timelineY ?? 32),
      duration: 5,
      offset: 0,
      positionX: (placement?.positionX ?? 0) + stagger.x,
      positionY: (placement?.positionY ?? 0) + stagger.y,
      positionZ: 0,
      scale: 100,
      scaleX: 100,
      scaleY: 100,
      rotation: 0,
      rotationX: 0,
      rotationY: 0,
      opacity: 100,
    };
    this.insertObjectClip(
      applyModulePropertyDefaults(clip, BUILT_IN_OBJECT_PROPERTIES[is2D ? "text2d" : "text"].properties),
    );
  };

  /** Backwards-compatible API: the original Text object is now explicitly 3D Text. */
  addTextObject = (placement?: Partial<Pick<ContextMenuState, "time" | "timelineY" | "positionX" | "positionY">>) =>
    this.addText3DObject(placement);

  addText3DObject = (placement?: Partial<Pick<ContextMenuState, "time" | "timelineY" | "positionX" | "positionY">>) =>
    this.addTextObjectWithMode("3d", placement);

  addText2DObject = (placement?: Partial<Pick<ContextMenuState, "time" | "timelineY" | "positionX" | "positionY">>) =>
    this.addTextObjectWithMode("2d", placement);

  addGroupObject = (placement?: Partial<Pick<ContextMenuState, "time" | "timelineY">>) => {
    const id = crypto.randomUUID();
    const start = this.snapTime(placement?.time ?? this.state.currentTime);
    const source: TimelineClip = {
      id,
      name: t("グループ"),
      kind: "group",
      color: "#4f6880",
      start,
      y: Math.max(0, placement?.timelineY ?? 40),
      duration: 8,
      offset: 0,
      groupHeight: 156,
    };
    const group = expandGroupToValidBoundary(this.state.clips, source);
    const clips = assignTimelineGroups([...this.state.clips, group]);
    this.update({
      clips,
      selectedClipId: id,
      selectedClipIds: [id],
      selectedAssetId: null,
      currentTime: start,
      contextMenu: null,
    });
    this.schedulePersistence();
  };

  addFilterObject = (placement?: Partial<Pick<ContextMenuState, "time" | "timelineY">>) => {
    const id = crypto.randomUUID();
    const start = this.snapTime(placement?.time ?? this.state.currentTime);
    let clip: TimelineClip = {
      id,
      name: t("フィルター"),
      kind: "filter",
      color: "#8b65a5",
      start,
      y: Math.max(0, placement?.timelineY ?? 32),
      duration: 5,
      offset: 0,
      visible: true,
      positionX: 0,
      positionY: 0,
      positionZ: 0,
      scale: 100,
      scaleX: 100,
      scaleY: 100,
      rotation: 0,
      rotationX: 0,
      rotationY: 0,
      opacity: 100,
      effects: [],
      keyframes: [],
      propertyActions: [
        { id: crypto.randomUUID(), kind: "transform" },
        { id: crypto.randomUUID(), kind: "effects" },
      ],
    };
    clip = placeTimelineClip(this.state.clips, clip);
    this.commitEdit({
      clips: assignTimelineGroups([...this.state.clips, clip]),
      selectedClipId: id,
      selectedClipIds: [id],
      selectedAssetId: null,
      activePreviewClipId: null,
      activePreviewView: "camera",
      currentTime: start,
      contextMenu: null,
      backgroundSelected: false,
    });
  };

  addParticleObject = (
    placement?: Partial<Pick<ContextMenuState, "time" | "timelineY" | "positionX" | "positionY">>,
  ) => {
    const id = crypto.randomUUID();
    const start = this.snapTime(placement?.time ?? this.state.currentTime);
    const clip: TimelineClip = {
      id,
      name: t("GPUパーティクル"),
      kind: "object",
      color: "#6ca6d9",
      start,
      y: Math.max(0, placement?.timelineY ?? 92),
      duration: 5,
      offset: 0,
      positionX: placement?.positionX ?? 0,
      positionY: placement?.positionY ?? 0,
      positionZ: 0,
      scale: 100,
      scaleX: 100,
      scaleY: 100,
      rotation: 0,
      rotationX: 0,
      rotationY: 0,
      opacity: 100,
      particleSystem: { count: 512, size: 0.06, spread: 3, speed: 1, color: 0x6ca6d9 },
    };
    this.insertObjectClip(clip);
  };

  addGeometryObject = (
    kind: GeometryKind,
    placement?: Partial<Pick<ContextMenuState, "time" | "timelineY" | "positionX" | "positionY">>,
    module?: ModuleReference,
  ) => {
    if (kind === "text") return this.addTextObject(placement);
    const contribution = module
      ? this.state.plugins
          .find((item) => item.id === module.moduleId && item.status === "active")
          ?.objects?.find((item) => item.id === module.exportId)
      : undefined;
    if (kind === "module" && !contribution) return;
    const id = crypto.randomUUID();
    const start = this.snapTime(placement?.time ?? this.state.currentTime);
    const stagger = this.objectStagger(start, placement?.positionX ?? 0, placement?.positionY ?? 0);
    const geometry = isThreeGeometryKind(kind)
      ? defaultThreeGeometry(`${id}:geometry`, kind)
      : {
          id: `${id}:geometry`,
          kind,
          ...(module
            ? {
                module,
                params: moduleParameterValues(numericPropertyParameters(contribution!)),
                values: modulePropertyValues(contribution!),
              }
            : {}),
        };
    const name = contribution?.name ?? (isThreeGeometryKind(kind) ? threeGeometryClassName(kind) : kind);
    const clip: TimelineClip = {
      id,
      name,
      kind: "object",
      color: "#4f83a8",
      start,
      y: Math.max(0, placement?.timelineY ?? 92),
      duration: 5,
      offset: 0,
      positionX: (placement?.positionX ?? 0) + stagger.x,
      positionY: (placement?.positionY ?? 0) + stagger.y,
      positionZ: 0,
      scale: 100,
      scaleX: 100,
      scaleY: 100,
      rotation: 0,
      rotationX: 0,
      rotationY: 0,
      opacity: 100,
      textColor: 0x3d73a0,
      geometry,
    };
    const properties =
      kind === "module" ? contributionProperties(contribution!, "object") : BUILT_IN_OBJECT_PROPERTIES[kind].properties;
    this.insertObjectClip(applyModulePropertyDefaults(clip, properties));
  };

  private objectStagger(time: number, x: number, y: number) {
    const overlapping = this.state.clips.filter(
      (clip) =>
        (clip.kind === "title" || clip.kind === "object") &&
        time >= clip.start &&
        time < clip.start + clip.duration &&
        Math.abs((clip.positionX ?? 0) - x) < 1 &&
        Math.abs((clip.positionY ?? 0) - y) < 1,
    ).length;
    return { x: overlapping * 160, y: overlapping * 90 };
  }

  private snapTime(time: number) {
    const safe = Math.max(0, time);
    return this.state.snapEnabled ? Math.round(safe * this.state.fps) / this.state.fps : safe;
  }

  private insertObjectClip(clip: TimelineClip) {
    clip = placeTimelineClip(this.state.clips, clip);
    this.commitEdit({
      clips: assignTimelineGroups([...this.state.clips, clip]),
      selectedClipId: clip.id,
      selectedClipIds: [clip.id],
      selectedAssetId: null,
      previewClipTabs: this.state.previewClipTabs.includes(clip.id)
        ? this.state.previewClipTabs
        : [...this.state.previewClipTabs, clip.id],
      activePreviewClipId: clip.id,
      currentTime: clip.start,
      contextMenu: null,
    });
  }

  copySelection = async () => {
    const copiedIds = timelineGroupDescendants(this.state.clips, this.state.selectedClipIds);
    const clips = this.state.clips.filter((item) => copiedIds.has(item.id));
    if (!clips.length) return false;
    const payload: ClipboardPayload = { type: "gfxutl/timeline-object", version: 2, clips };
    this.memoryClipboard = payload;
    try {
      await navigator.clipboard?.writeText(JSON.stringify(payload));
    } catch {
      /* In-memory fallback remains available. */
    }
    this.toast(
      clips.length === 1
        ? t("{name} をコピーしました", { name: clips[0].name })
        : t("{count} 個のオブジェクトをコピーしました", { count: clips.length }),
    );
    return true;
  };

  cutSelection = async () => {
    const ids = [...timelineGroupDescendants(this.state.clips, this.state.selectedClipIds)];
    if (!ids.length || !(await this.copySelection())) return;
    this.commitEdit({
      clips: assignTimelineGroups(this.state.clips.filter((clip) => !ids.includes(clip.id))),
      selectedClipId: null,
      selectedClipIds: [],
      selectedAssetId: null,
      previewClipTabs: this.state.previewClipTabs.filter((id) => !ids.includes(id)),
      activePreviewClipId:
        this.state.activePreviewClipId && ids.includes(this.state.activePreviewClipId)
          ? null
          : this.state.activePreviewClipId,
    });
  };

  pasteFromClipboard = async () => {
    let payload = this.memoryClipboard;
    try {
      const text = await navigator.clipboard?.readText();
      if (text) {
        const parsed = JSON.parse(text) as Partial<ClipboardPayload>;
        if (parsed.type === "gfxutl/timeline-object" && parsed.version === 2 && parsed.clips?.length)
          payload = parsed as ClipboardPayload;
      }
    } catch {
      /* Clipboard permission may be unavailable; use the session fallback. */
    }
    if (!payload) {
      this.toast(t("貼り付け可能なGfxUtlオブジェクトがありません"));
      return;
    }
    const menu = this.state.contextMenu;
    const minStart = Math.min(...payload.clips.map((clip) => clip.start));
    const minY = Math.min(...payload.clips.map((clip) => clip.y));
    const targetStart = this.snapTime(menu?.time ?? this.state.currentTime);
    const targetY = Math.max(0, menu?.timelineY ?? minY + 24);
    const idMap = new Map(payload.clips.map((source) => [source.id, crypto.randomUUID()]));
    let pasted = payload.clips.map((source) => {
      const id = idMap.get(source.id)!;
      return {
        ...structuredClone(source),
        id,
        geometry: source.geometry ? { ...structuredClone(source.geometry), id: `${id}:geometry` } : undefined,
        groupId: source.groupId ? idMap.get(source.groupId) : undefined,
        start: targetStart + source.start - minStart,
        y: targetY + source.y - minY,
        positionX: menu?.scope === "preview" ? menu.positionX : source.positionX,
        positionY: menu?.scope === "preview" ? menu.positionY : source.positionY,
      } satisfies TimelineClip;
    });
    // Keep a pasted block intact, moving it down until it no longer straddles
    // any existing container boundary.
    for (let attempt = 0; attempt < 100 && hasGroupBoundaryCrossing([...this.state.clips, ...pasted]); attempt += 1) {
      pasted = pasted.map((clip) => ({ ...clip, y: clip.y + 40 }));
    }
    if (hasGroupBoundaryCrossing([...this.state.clips, ...pasted])) {
      const existingBottom = Math.max(
        0,
        ...this.state.clips.filter((clip) => clip.kind === "group").map((clip) => clip.y + (clip.groupHeight ?? 156)),
      );
      const pastedTop = Math.min(...pasted.map((clip) => clip.y));
      pasted = pasted.map((clip) => ({ ...clip, y: clip.y + existingBottom + 40 - pastedTop }));
    }
    const clips = assignTimelineGroups([...this.state.clips, ...pasted]);
    this.commitEdit({
      clips,
      selectedClipId: pasted.at(-1)?.id ?? null,
      selectedClipIds: pasted.map((clip) => clip.id),
      contextMenu: null,
    });
    this.toast(
      pasted.length === 1
        ? t("{name} を貼り付けました", { name: pasted[0].name })
        : t("{count} 個のオブジェクトを貼り付けました", { count: pasted.length }),
    );
  };

  splitSelectionAt = (time = this.state.contextMenu?.time ?? this.state.currentTime) => {
    const frame = 1 / this.state.fps;
    const selected = new Set(this.state.selectedClipIds);
    const created: TimelineClip[] = [];
    const clips = this.state.clips.flatMap((clip) => {
      if (
        clip.kind === "group" ||
        clip.locked ||
        !selected.has(clip.id) ||
        time <= clip.start + frame / 2 ||
        time >= clip.start + clip.duration - frame / 2
      )
        return [clip];
      const leftDuration = time - clip.start;
      const id = crypto.randomUUID();
      const right: TimelineClip = {
        ...structuredClone(clip),
        id,
        start: time,
        duration: clip.duration - leftDuration,
        offset: splitSourceOffsets(clip, leftDuration).right,
        geometry: clip.geometry ? { ...structuredClone(clip.geometry), id: `${id}:geometry` } : undefined,
      };
      created.push(right);
      return [{ ...clip, duration: leftDuration }, right];
    });
    if (!created.length) {
      this.toast(t("カット位置がクリップの範囲外です"));
      return;
    }
    this.commitEdit({
      clips,
      selectedClipId: created.at(-1)!.id,
      selectedClipIds: created.map((clip) => clip.id),
      contextMenu: null,
    });
  };

  addMask = (clipId: string, shape: ClipMask["shape"] = "rectangle") => {
    const clip = this.state.clips.find((item) => item.id === clipId);
    if (!clip || !applicableClipActionKinds(clip).includes("masks")) return;
    const mask: ClipMask = {
      id: crypto.randomUUID(),
      name: t("マスク {number}", { number: (clip.masks?.length ?? 0) + 1 }),
      enabled: true,
      shape,
      mode: "add",
      inverted: false,
      x: 50,
      y: 50,
      width: 70,
      height: 70,
      feather: 0,
      opacity: 100,
      rotation: 0,
      roundness: 25,
    };
    this.updateClip(clipId, { masks: [...(clip.masks ?? []), mask] });
  };

  updateMask = (clipId: string, maskId: string, patch: Partial<ClipMask>) => {
    const clip = this.state.clips.find((item) => item.id === clipId);
    if (clip)
      this.updateClip(clipId, {
        masks: (clip.masks ?? []).map((mask) => (mask.id === maskId ? { ...mask, ...patch } : mask)),
      });
  };

  removeMask = (clipId: string, maskId: string) => {
    const clip = this.state.clips.find((item) => item.id === clipId);
    if (clip) this.updateClip(clipId, { masks: (clip.masks ?? []).filter((mask) => mask.id !== maskId) });
  };

  updateObjectProperty = (clipId: string, key: string, value: ModulePropertyValue) => {
    const clip = this.state.clips.find((clip) => clip.id === clipId);
    if (!clip) return;
    const properties = objectProperties(clip, this.state.plugins);
    const property = Object.hasOwn(properties, key) ? properties[key] : undefined;
    if (!property) throw new Error(`Unknown module property: ${key}`);
    const next = updateModuleProperty(applyModulePropertyDefaults(clip, properties), property, value);
    this.updateClip(
      clipId,
      Object.fromEntries(Object.entries(next).filter(([field, value]) => value !== clip[field as keyof TimelineClip])),
    );
  };

  updateEffectProperty = (clipId: string, effectId: string, key: string, value: ModulePropertyValue) => {
    const clip = this.state.clips.find((clip) => clip.id === clipId);
    const effect = clip?.effects?.find((effect) => effect.id === effectId);
    if (!clip || !effect || clip.locked) return;
    const properties = effectProperties(effect, this.state.plugins);
    const property = Object.hasOwn(properties, key) ? properties[key] : undefined;
    if (!property) throw new Error(`Unknown module property: ${key}`);
    const next = updateModuleProperty(effect, property, value);
    this.updateClip(clipId, { effects: clip.effects!.map((item) => (item.id === effectId ? next : item)) });
  };

  addModuleObject = (moduleId: string, exportId: string) =>
    this.addGeometryObject("module", undefined, { moduleId, exportId });

  addModuleEffect = (clipId: string, moduleId: string, exportId: string) => {
    const contribution = this.state.plugins
      .find((item) => item.id === moduleId && item.status === "active")
      ?.effects?.find((item) => item.id === exportId);
    if (!contribution) return;
    const effect: ClipEffect = {
      id: crypto.randomUUID(),
      kind: "module",
      name: contribution.name,
      enabled: true,
      module: { moduleId, exportId },
      params: moduleParameterValues(numericPropertyParameters(contribution)),
      values: modulePropertyValues(contribution),
    };
    this.commitEdit({
      clips: this.state.clips.map((clip) =>
        clip.id === clipId ? { ...clip, effects: [...(clip.effects ?? []), effect] } : clip,
      ),
    });
  };

  addEffect = (clipId: string, kind: Exclude<ClipEffectKind, "module">) => {
    const effect = createCatalogEffect(kind, t);
    this.commitEdit({
      clips: this.state.clips.map((clip) =>
        clip.id === clipId ? { ...clip, effects: [...(clip.effects ?? []), effect] } : clip,
      ),
    });
  };

  updateEffect = (
    clipId: string,
    effectId: string,
    patch: { name?: string; enabled?: boolean; params?: Record<string, number> },
  ) => {
    this.commitEdit({
      clips: this.state.clips.map((clip) =>
        clip.id === clipId
          ? {
              ...clip,
              effects: (clip.effects ?? []).map((effect) =>
                effect.id === effectId
                  ? ({
                      ...effect,
                      ...patch,
                      params: patch.params
                        ? effect.kind === "module"
                          ? moduleParameterValues(
                              numericPropertyParameters(
                                this.state.plugins
                                  .find((item) => item.id === effect.module.moduleId)
                                  ?.effects?.find((item) => item.id === effect.module.exportId) ?? {
                                  id: effect.module.exportId,
                                  name: effect.name,
                                },
                              ),
                              patch.params,
                            )
                          : normalizeEffectParameters(effect.kind, patch.params)
                        : effect.params,
                    } as ClipEffect)
                  : effect,
              ),
            }
          : clip,
      ),
    });
  };

  removeEffect = (clipId: string, effectId: string) => {
    this.commitEdit({
      clips: this.state.clips.map((clip) =>
        clip.id === clipId
          ? {
              ...clip,
              effects: (clip.effects ?? []).filter((effect) => effect.id !== effectId),
              keyframes: (clip.keyframes ?? []).filter(
                (keyframe) => !keyframe.property.startsWith(`effect.${effectId}.`),
              ),
            }
          : clip,
      ),
    });
  };

  moveEffect = (clipId: string, effectId: string, direction: -1 | 1) => {
    this.commitEdit({
      clips: this.state.clips.map((clip) => {
        if (clip.id !== clipId) return clip;
        const effects = [...(clip.effects ?? [])];
        const index = effects.findIndex((effect) => effect.id === effectId);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= effects.length) return clip;
        [effects[index], effects[target]] = [effects[target], effects[index]];
        return { ...clip, effects };
      }),
    });
  };

  addKeyframe = (
    clipId: string,
    property: KeyframeProperty,
    value: number,
    interpolation: ClipKeyframe["interpolation"] = "smooth",
  ) => {
    const clip = this.state.clips.find((item) => item.id === clipId);
    if (!clip) return;
    const time = Math.max(0, Math.min(clip.duration, this.state.currentTime - clip.start));
    const tolerance = 0.5 / this.state.fps;
    let keyframes: ClipKeyframe[] = (clip.keyframes ?? []).map((keyframe) => ({
      ...keyframe,
      easing: keyframe.easing ? { ...keyframe.easing } : undefined,
    }));
    const existing = keyframes.find(
      (keyframe) => keyframe.property === property && Math.abs(keyframe.time - time) <= tolerance,
    );
    if (existing)
      keyframes = keyframes.map((keyframe) =>
        keyframe.id === existing.id ? { ...keyframe, value, interpolation, time } : keyframe,
      );
    else keyframes.push({ id: crypto.randomUUID(), property, value, time, interpolation });
    keyframes.sort((a, b) => a.time - b.time || a.property.localeCompare(b.property));
    this.updateClip(clipId, { keyframes });
  };

  addEmptyKeyframe = (clipId: string, requestedTime: number) => {
    const clip = this.state.clips.find((item) => item.id === clipId);
    if (!clip || clip.locked || !applicableClipActionKinds(clip).includes("keyframes")) return undefined;
    const time = resolveTimelineKeyframeTime(requestedTime, clip.duration, this.state.fps, this.state.snapEnabled);
    const tolerance = 0.5 / Math.max(1, this.state.fps);
    let keyframes: ClipKeyframe[] = (clip.keyframes ?? []).map((keyframe) => ({
      ...keyframe,
      easing: keyframe.easing ? { ...keyframe.easing } : undefined,
    }));
    const existing = keyframes.find(
      (keyframe) => keyframe.property === "" && Math.abs(keyframe.time - time) <= tolerance,
    );
    if (existing)
      keyframes = keyframes.map((keyframe) => (keyframe.id === existing.id ? { ...keyframe, time } : keyframe));
    else keyframes.push(createEmptyTimelineKeyframe(crypto.randomUUID(), time));
    keyframes.sort((a, b) => a.time - b.time || a.property.localeCompare(b.property));
    const actions = resolveClipPropertyActions(clip);
    this.updateClip(clipId, {
      keyframes,
      ...(clip.propertyActions !== undefined && !actions.some((action) => action.kind === "keyframes")
        ? { propertyActions: [...actions, { id: crypto.randomUUID(), kind: "keyframes" as const }] }
        : {}),
    });
    return time;
  };

  updateKeyframe = (clipId: string, keyframeId: string, patch: Partial<ClipKeyframe>) => {
    const clip = this.state.clips.find((item) => item.id === clipId);
    if (!clip) return;
    this.updateClip(clipId, {
      keyframes: (clip.keyframes ?? [])
        .map((keyframe) => (keyframe.id === keyframeId ? { ...keyframe, ...patch } : keyframe))
        .sort((a, b) => a.time - b.time),
    });
  };

  removeKeyframe = (clipId: string, keyframeId: string) => {
    const clip = this.state.clips.find((item) => item.id === clipId);
    if (clip)
      this.updateClip(clipId, { keyframes: (clip.keyframes ?? []).filter((keyframe) => keyframe.id !== keyframeId) });
  };

  addAssetToTimeline = (assetId: string, start: number, y: number) => {
    const asset = this.state.assets.find((item) => item.id === assetId);
    if (!asset) return;
    const duration =
      asset.kind === "image" || asset.kind === "model"
        ? Math.max(5, asset.duration || 0)
        : Math.max(0.1, asset.duration || 5);
    const nextStart = this.state.snapEnabled
      ? Math.round(Math.max(0, start) * this.state.fps) / this.state.fps
      : Math.max(0, start);
    const id = crypto.randomUUID();
    const clip = placeTimelineClip(this.state.clips, {
      id,
      assetId,
      y: Math.max(0, y),
      name: asset.name,
      start: nextStart,
      duration,
      offset: 0,
      color: asset.color,
      kind: asset.kind === "audio" ? "audio" : asset.kind === "model" || asset.codec === "SVG" ? "object" : "video",
      positionX: 0,
      positionY: 0,
      positionZ: 0,
      scale: 100,
      scaleX: 100,
      scaleY: 100,
      rotation: 0,
      rotationX: 0,
      rotationY: 0,
      opacity: 100,
      castShadow: true,
      receiveShadow: true,
      modelAnimationLayers:
        asset.kind === "model" && asset.animationNames?.[0]
          ? [
              {
                id: crypto.randomUUID(),
                animation: asset.animationNames[0],
                enabled: true,
                weight: 1,
                timeScale: 1,
                offset: 0,
                loop: "repeat",
                additive: false,
              },
            ]
          : undefined,
    });
    this.commitEdit({
      clips: assignTimelineGroups([...this.state.clips, clip]),
      selectedClipId: id,
      selectedClipIds: [id],
      previewClipTabs: this.state.previewClipTabs.includes(id)
        ? this.state.previewClipTabs
        : [...this.state.previewClipTabs, id],
      activePreviewClipId: id,
      currentTime: clip.start,
    });
  };

  exportVideo = async () => {
    const generation = this.projectGeneration;
    if (this.state.exportStatus === "exporting") return;
    const settings = this.state.exportSettings;
    const extension = settings.format === "cmaf" ? "m4s" : settings.format;
    const filename = `${settings.filename.trim() || "GfxUtl Export"}.${extension}`;
    const initFilename = `${settings.filename.trim() || "GfxUtl Export"}-init.mp4`;
    let handle: FileSystemFileHandle | undefined;
    let initHandle: FileSystemFileHandle | undefined;
    try {
      if (window.showSaveFilePicker) {
        const fileType: { description: string; accept: Record<string, string[]> } =
          settings.format === "mov"
            ? { description: "QuickTime Video", accept: { "video/quicktime": [`.${extension}`] } }
            : settings.format === "webm"
              ? { description: "WebM Video", accept: { "video/webm": [`.${extension}`] } }
              : {
                  description: settings.format === "cmaf" ? "CMAF Media Segment" : "MPEG-4 Video",
                  accept: { "video/mp4": [`.${extension}`] },
                };
        handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [fileType],
        });
        if (settings.format === "cmaf") {
          initHandle = await window.showSaveFilePicker({
            suggestedName: initFilename,
            types: [{ description: "CMAF Initialization Segment", accept: { "video/mp4": [".mp4"] } }],
          });
        }
      }
      this.update({ exportStatus: "exporting", exportProgress: 0 });
      // Register disk-backed Files without opening preview decoders for future clips.
      const clips = this.getRenderClips();
      const scene = this.state.background.scene;
      for (const assetId of collectExportAssetIds(clips, scene)) {
        if (this.runtimeFiles.has(assetId)) continue;
        const asset = this.state.assets.find((item) => item.id === assetId);
        const file =
          (await asset?.handle?.getFile()) ??
          (asset?.sourcePath ? await this.loadExplorerFile(asset.sourcePath) : undefined);
        if (generation !== this.projectGeneration) return;
        if (!asset || !file || !this.state.assets.some((item) => item.id === assetId))
          throw new Error(t("書き出しに必要な素材を再接続してください"));
        const initFile = await asset.initHandle?.getFile();
        if (generation !== this.projectGeneration) return;
        if (asset.kind === "image" && isSvgImageFile(file)) await this.registerRuntimeFile(asset, file, initFile);
        else this.registerAvailableFile(assetId, file, initFile);
      }
      const result = await this.engine.exportVideo(
        settings,
        Math.max(1 / settings.fps, settings.endTime - settings.startTime),
        clips,
        scene,
        this.state.settings.audioChannels,
        { handle, initHandle },
      );
      if (generation !== this.projectGeneration) return;
      const blob = result.file;
      const initBlob = result.initFile;
      if (initBlob) downloadBlob(initBlob, initFilename);
      if (blob) downloadBlob(blob, filename);
      this.update({ exportStatus: "done", exportProgress: 1 });
      this.toast(t("{name} を書き出しました", { name: filename }));
    } catch (error) {
      if (generation !== this.projectGeneration) return;
      if ((error as DOMException).name === "AbortError") {
        this.update({ exportStatus: "idle", exportProgress: 0 });
        return;
      }
      this.update({ exportStatus: "error" });
      this.toast(
        error instanceof Error ? t("書き出し失敗: {message}", { message: error.message }) : t("書き出しに失敗しました"),
      );
    }
  };

  cancelExport = () => {
    if (this.state.exportStatus !== "exporting") return;
    this.engine.cancelExport();
  };

  exportCurrentFrame = async () => {
    const generation = this.projectGeneration;
    const filename = `${this.state.exportSettings.filename.trim() || "GfxUtl Frame"}-${Math.round(
      this.state.currentTime * this.state.fps,
    )
      .toString()
      .padStart(6, "0")}.png`;
    try {
      let handle: FileSystemFileHandle | undefined;
      if (window.showSaveFilePicker)
        handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: "PNG Image", accept: { "image/png": [".png"] } }],
        });
      const result = await this.engine.exportStill(
        this.state.exportSettings.width,
        this.state.exportSettings.height,
        this.state.currentTime,
        this.getRenderClips(),
        this.state.background.scene,
      );
      if (generation !== this.projectGeneration) return;
      const blob = new Blob([result.buffer], { type: result.mimeType });
      if (handle) {
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
      } else {
        const url = URL.createObjectURL(blob);
        const anchor = window.document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
      this.toast(t("{name} を書き出しました", { name: filename }));
    } catch (error) {
      if ((error as DOMException).name !== "AbortError")
        this.toast(
          error instanceof Error
            ? t("静止画の書き出し失敗: {message}", { message: error.message })
            : t("静止画を書き出せませんでした"),
        );
    }
  };

  private toast(message: string) {
    this.update({ notice: message });
    window.setTimeout(() => {
      if (this.state.notice === message) this.update({ notice: null });
    }, 3200);
  }

  openModel = async () => {
    try {
      let file: File;
      let handle: FileSystemFileHandle | undefined;
      if (window.showOpenFilePicker) {
        [handle] = await window.showOpenFilePicker({
          multiple: false,
          types: [{ description: "glTF", accept: { "model/gltf-binary": [".glb"], "model/gltf+json": [".gltf"] } }],
        });
        file = await handle.getFile();
      } else {
        file = await this.openWithInput(".glb,.gltf,model/gltf-binary,model/gltf+json");
      }
      await this.importMediaFile(file, handle);
    } catch (error) {
      if ((error as DOMException).name !== "AbortError")
        this.toast(
          error instanceof Error
            ? t("3Dモデルを開けませんでした: {message}", { message: error.message })
            : t("3Dモデルを開けませんでした"),
        );
    }
  };

  openMedia = async () => {
    try {
      let file: File;
      let handle: FileSystemFileHandle | undefined;
      let initFile: File | undefined;
      let initHandle: FileSystemFileHandle | undefined;
      if (window.showOpenFilePicker) {
        [handle] = await window.showOpenFilePicker({
          multiple: false,
          types: [
            {
              description: "Media",
              accept: {
                "video/*": [".mp4", ".mov", ".webm", ".mkv", ".m4s", ".cmfv"],
                "audio/*": [".wav", ".mp3", ".aac", ".flac", ".cmfa"],
                "image/*": [".png", ".jpg", ".jpeg", ".webp", ".svg", ".hdr", ".exr"],
              },
            },
          ],
        });
        file = await handle.getFile();
      } else {
        file = await this.openWithInput("video/*,audio/*,image/*,.m4s,.cmfv,.cmfa,.svg,.hdr,.exr");
      }
      if (isCmafMediaSegmentName(file.name)) {
        if (window.showOpenFilePicker) {
          [initHandle] = await window.showOpenFilePicker({
            multiple: false,
            types: [{ description: "CMAF Initialization Segment", accept: { "video/mp4": [".mp4"] } }],
          });
          initFile = await initHandle.getFile();
        } else initFile = await this.openWithInput(".mp4,video/mp4");
      }

      await this.importMediaFile(file, handle, undefined, initFile, initHandle);
    } catch (error) {
      if ((error as DOMException).name !== "AbortError") this.toast(t("メディアを開けませんでした"));
    }
  };

  importMediaFile = async (
    file: File,
    handle?: FileSystemFileHandle,
    sourcePath?: string,
    initFile?: File,
    initHandle?: FileSystemFileHandle,
  ) => {
    const generation = this.projectGeneration;
    const kind = mediaKindForFile(file);
    if (!kind) {
      this.toast(t("{name} は対応していないファイルです", { name: file.name }));
      return null;
    }
    const existing = this.state.assets.find((asset) =>
      sourcePath
        ? asset.sourcePath === sourcePath
        : asset.name === file.name && asset.size === file.size && asset.lastModified === file.lastModified,
    );
    const id = existing?.id ?? crypto.randomUUID();
    const extension = file.name.split(".").pop()?.toLowerCase();
    const asset: MediaAsset = existing
      ? {
          ...existing,
          handle: handle ?? existing.handle,
          initHandle: initHandle ?? existing.initHandle,
          sourcePath: sourcePath ?? existing.sourcePath,
          fileStatus: "loading",
        }
      : {
          id,
          name: file.name,
          kind,
          duration: kind === "image" ? 0 : kind === "model" ? 5 : 10,
          size: file.size,
          lastModified: file.lastModified,
          sourcePath,
          color: mediaColor(kind),
          handle,
          initHandle,
          fileStatus: "loading",
        };
    this.update({
      assets: existing
        ? this.state.assets.map((item) => (item.id === id ? asset : item))
        : [...this.state.assets, asset],
      selectedAssetId: id,
      selectedClipId: null,
      selectedClipIds: [],
    });
    try {
      const info = await this.registerRuntimeFile(asset, file, initFile);
      // Waveforms are requested by the first visible thumbnail and persisted
      // afterwards; they are not part of the file-import critical path.
      const retainWaveform =
        kind === "audio" &&
        existing?.size === file.size &&
        existing.lastModified === file.lastModified &&
        existing.waveformVersion === AUDIO_WAVEFORM_VERSION;
      const readyAsset = {
        ...asset,
        ...info,
        waveformPeaks: retainWaveform ? existing.waveformPeaks : undefined,
        waveformVersion: retainWaveform ? existing.waveformVersion : undefined,
        fileStatus: "ready" as const,
      };
      this.update({ assets: this.state.assets.map((item) => (item.id === id ? readyAsset : item)) });
      this.renderPreview(true);
      if (handle) {
        await saveHandleProject(readyAsset).catch(() => {
          /* Persistence failure must not invalidate a decoded asset. */
        });
      }
      this.toast(
        t("{name} を読み込みました{extension}", {
          name: file.name,
          extension: extension ? ` · ${extension.toUpperCase()}` : "",
        }),
      );
      return id;
    } catch (error) {
      if (generation !== this.projectGeneration) return null;
      this.update({
        assets: this.state.assets.map((item) => (item.id === id ? { ...item, fileStatus: "missing" } : item)),
      });
      this.toast(
        error instanceof Error
          ? `${file.name}: ${error.message}`
          : t("{name} を読み込めませんでした", { name: file.name }),
      );
      return null;
    }
  };

  clearExplorerFiles = () => this.explorerFiles.clear();

  stageExplorerFile = (
    sourcePath: string,
    file?: File,
    handle?: FileSystemFileHandle,
    loadFile?: () => Promise<File>,
  ) => {
    this.explorerFiles.set(sourcePath, { file, handle, loadFile });
  };

  loadTextureImageFile = async (assetId?: string, sourcePath?: string) => {
    let file: File | undefined;
    if (assetId) {
      const asset = this.state.assets.find((item) => item.id === assetId);
      if (!asset || asset.kind !== "image") return undefined;
      file =
        this.runtimeFiles.get(assetId) ??
        (asset.sourcePath ? await this.loadExplorerFile(asset.sourcePath) : undefined) ??
        (await asset.handle?.getFile());
    } else if (sourcePath) {
      file = await this.loadExplorerFile(sourcePath);
    }
    if (!file || !isTextureImageFile(file)) return undefined;
    return file;
  };

  addExplorerFileToTimeline = async (sourcePath: string, start: number, y: number) => {
    const existing = this.state.assets.find((asset) => asset.sourcePath === sourcePath);
    let assetId = existing?.fileStatus === "ready" ? existing.id : null;
    if (!assetId) {
      const source = this.explorerFiles.get(sourcePath);
      const file = await this.loadExplorerFile(sourcePath);
      if (!file) return;
      assetId = await this.importMediaFile(file, source?.handle, sourcePath);
    }
    if (assetId) this.addAssetToTimeline(assetId, start, y);
  };

  private async loadExplorerFile(sourcePath: string) {
    const source = this.explorerFiles.get(sourcePath);
    if (!source) return undefined;
    let file = source.file;
    if (!file && source.handle) file = await source.handle.getFile();
    if (!file && source.loadFile) file = await source.loadFile();
    if (file && !source.file && !source.handle && !source.loadFile) source.file = file;
    return file;
  }

  private openWithInput(accept: string) {
    return new Promise<File>((resolve, reject) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = accept;
      input.onchange = () =>
        input.files?.[0] ? resolve(input.files[0]) : reject(new DOMException("No file", "AbortError"));
      input.click();
    });
  }

  clearCache = () => this.engine.clearCache();
  upsertGeometry = (object: SceneObjectSpec) => this.engine.upsertGeometry(object);
  removeGeometry = (id: string) => this.engine.removeGeometry(id);
}

function mediaColor(kind: MediaAsset["kind"]) {
  if (kind === "audio") return "#50766c";
  if (kind === "model") return "#557f9d";
  if (kind === "image") return "#817869";
  return "#7e8072";
}

async function queryReadPermission(handle: FileSystemFileHandle) {
  const permissionHandle = handle as FileSystemFileHandle & {
    queryPermission?: (options: { mode: "read" }) => Promise<PermissionState>;
  };
  return permissionHandle.queryPermission ? permissionHandle.queryPermission({ mode: "read" }) : "prompt";
}

async function requestReadPermission(handle: FileSystemFileHandle) {
  const permissionHandle = handle as FileSystemFileHandle & {
    requestPermission?: (options: { mode: "read" }) => Promise<PermissionState>;
  };
  return permissionHandle.requestPermission ? permissionHandle.requestPermission({ mode: "read" }) : "prompt";
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function isCmafMediaSegmentName(name: string) {
  return /\.(?:m4s|cmfv|cmfa)$/i.test(name);
}
