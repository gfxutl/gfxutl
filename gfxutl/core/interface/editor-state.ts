import type { EditorState, EditorLayout, EditorSettings } from "../domain/editor-types";
import { defaultLayout, defaultSettings, defaultSceneSettings } from "../domain/editor-defaults";
import { DEFAULT_SEQUENCE_DURATION } from "../domain/sequence-duration";
import { DEFAULT_COMPOSITION_SIZE } from "../domain/composition-size";
import { translateCurrent as t } from "../i18n/locale";
const MiB = 1024 * 1024;
function loadLayout(): EditorLayout {
  try {
    const stored = JSON.parse(localStorage.getItem("gfxutl:layout") ?? "null") as Partial<EditorLayout> | null;
    return stored ? { ...defaultLayout, ...stored } : defaultLayout;
  } catch {
    return defaultLayout;
  }
}

function loadSettings(): EditorSettings {
  try {
    const stored = JSON.parse(localStorage.getItem("gfxutl:settings") ?? "null") as Partial<EditorSettings> | null;
    if (!stored) return defaultSettings;
    const maxBytes = Math.max(
      32 * MiB,
      Math.min(2_048 * MiB, Number(stored.ramPreviewMaxBytes) || defaultSettings.ramPreviewMaxBytes),
    );
    return {
      ramPreviewEnabled: stored.ramPreviewEnabled !== false,
      ramPreviewMaxBytes: maxBytes,
      audioChannels: stored.audioChannels === "mono" ? "mono" : "stereo",
      autoKeyEnabled: stored.autoKeyEnabled === true,
    };
  } catch {
    return defaultSettings;
  }
}

export function createInitialEditorState(): EditorState {
  const loadedSettings = loadSettings();
  return {
    projectName: "Untitled Project",
    projectDirty: false,
    canUndo: false,
    canRedo: false,
    markers: [],
    loopPlayback: false,
    fps: 30,
    duration: DEFAULT_SEQUENCE_DURATION,
    currentTime: 0,
    playing: false,
    zoom: 1,
    timelineVerticalZoom: 1,
    snapEnabled: true,
    selectedClipId: null,
    selectedClipIds: [],
    selectedCameraKeyframeIds: [],
    previewClipTabs: [],
    activePreviewClipId: null,
    previewCropClipId: null,
    activePreviewView: "camera",
    selectedAssetId: null,
    backgroundSelected: true,
    background: {
      id: "background",
      name: t("背景オブジェクト"),
      color: 0xffffff,
      ...DEFAULT_COMPOSITION_SIZE,
      scene: structuredClone(defaultSceneSettings),
    },
    assets: [],
    clips: [],
    fonts: [],
    plugins: [],
    cache: { usedBytes: 0, maxBytes: loadedSettings.ramPreviewMaxBytes, entries: 0, codec: "H.264" },
    mediaBuffer: { usedBytes: 0, maxBytes: 128 * MiB, entries: 0, pending: 0, instances: 0 },
    engine: "initializing",
    cameraProjection: "orthographic",
    mediaBunnyReady: false,
    fileSystemAccess:
      typeof window !== "undefined" && ("showDirectoryPicker" in window || "showOpenFilePicker" in window),
    localFontAccess: typeof window !== "undefined" && "queryLocalFonts" in window,
    notice: null,
    dialog: null,
    layout: loadLayout(),
    settings: loadedSettings,
    leftPanelTab: "media",
    exportSettings: {
      format: "mp4",
      videoCodec: "avc",
      audioCodec: "aac",
      width: 1920,
      height: 1080,
      fps: 30,
      bitrate: 8_000_000,
      audioBitrate: 192_000,
      filename: "Untitled Project",
      startTime: 0,
      endTime: 32,
    },
    exportStatus: "idle",
    exportProgress: 0,
    videoFramesRendered: 0,
    geometryObjectsReady: 0,
    activeSceneObjects: 0,
    activeImageObjects: 0,
    playingAudioObjects: 0,
    previewSource: "realtime",
    cachedFramesDisplayed: 0,
    previewFramesRendered: 0,
    rendererStats: { calls: 0, triangles: 0, lines: 0, points: 0, geometries: 0, textures: 0, frameMs: 0 },
    contextMenu: null,
  };
}
