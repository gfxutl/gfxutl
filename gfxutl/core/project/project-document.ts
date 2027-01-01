import { validateProject } from "./project-validation";
import type {
  BackgroundObject,
  EditorSettings,
  FontFaceInfo,
  MediaAsset,
  TimelineClip,
  TimelineMarker,
} from "../domain/editor-types";
import type { RendererPluginInfo } from "../plugins/plugin-types";
import type { ExportSettings } from "../protocol/engine-protocol";
import { normalizeBackgroundSize } from "../domain/composition-size";
import { alignExportRangeToSequence, sequenceEnd } from "../domain/sequence-duration";

export const PROJECT_DOCUMENT_VERSION = 4 as const;

export type SavedMediaAsset = Omit<MediaAsset, "handle" | "initHandle" | "fileStatus">;
export type SavedPlugin = Pick<RendererPluginInfo, "id" | "name" | "version" | "entry" | "source">;

export interface ProjectDocument {
  application: "GfxUtl";
  version: typeof PROJECT_DOCUMENT_VERSION;
  name: string;
  savedAt: string;
  fps: number;
  duration: number;
  background: BackgroundObject;
  assets: SavedMediaAsset[];
  clips: TimelineClip[];
  fonts: FontFaceInfo[];
  plugins: SavedPlugin[];
  markers: TimelineMarker[];
  loopPlayback: boolean;
  settings: EditorSettings;
  exportSettings: ExportSettings;
}

export interface ProjectDocumentSource {
  name: string;
  fps: number;
  duration: number;
  background: BackgroundObject;
  assets: MediaAsset[];
  clips: TimelineClip[];
  fonts?: FontFaceInfo[];
  plugins?: RendererPluginInfo[];
  markers?: TimelineMarker[];
  loopPlayback?: boolean;
  settings: EditorSettings;
  exportSettings: ExportSettings;
}

export function createProjectDocument(source: ProjectDocumentSource): ProjectDocument {
  const fps = clampNumber(source.fps, 1, 240, 30);
  const duration = sequenceEnd(source.clips, fps, finite(source.duration, 32));
  return {
    application: "GfxUtl",
    version: PROJECT_DOCUMENT_VERSION,
    name: source.name.trim() || "Untitled Project",
    savedAt: new Date().toISOString(),
    fps,
    duration,
    background: structuredClone(normalizeBackgroundSize(source.background)),
    assets: source.assets.map(saveAsset),
    clips: source.clips.map(stripRemovedClipData),
    fonts: structuredClone(source.fonts ?? []),
    plugins: (source.plugins ?? []).map(savePlugin),
    markers: structuredClone(source.markers ?? []),
    loopPlayback: source.loopPlayback === true,
    settings: structuredClone(source.settings),
    exportSettings: structuredClone(alignExportRangeToSequence(source.exportSettings, duration)),
  };
}

export function parseProjectDocument(text: string): ProjectDocument {
  return decodeProjectDocument(JSON.parse(text));
}

export function decodeProjectDocument(input: unknown): ProjectDocument {
  const value = validateProject(structuredClone(input));
  const fps = clampNumber(value.fps, 1, 240, 30);
  const duration = sequenceEnd(value.clips, fps, finite(value.duration, 32));
  return {
    application: "GfxUtl",
    version: PROJECT_DOCUMENT_VERSION,
    name: typeof value.name === "string" && value.name.trim() ? value.name.trim() : "Untitled Project",
    savedAt: typeof value.savedAt === "string" ? value.savedAt : new Date(0).toISOString(),
    fps,
    duration,
    background: structuredClone(normalizeBackgroundSize(value.background, value.exportSettings)),
    assets: value.assets.map(saveAsset),
    clips: value.clips.map(stripRemovedClipData),
    fonts: Array.isArray(value.fonts) ? structuredClone(value.fonts) : [],
    plugins: Array.isArray(value.plugins) ? value.plugins.map(savePlugin) : [],
    markers: Array.isArray(value.markers) ? structuredClone(value.markers) : [],
    loopPlayback: value.loopPlayback === true,
    settings: { ...structuredClone(value.settings), autoKeyEnabled: value.settings.autoKeyEnabled === true },
    exportSettings: structuredClone(alignExportRangeToSequence(value.exportSettings, duration)),
  };
}

function stripRemovedClipData(clip: TimelineClip) {
  const cleaned = structuredClone(clip);
  const legacy = cleaned as unknown as {
    postProcess?: unknown;
    propertyActions?: Array<{ id: string; kind: string }>;
  };
  delete legacy.postProcess;
  if (legacy.propertyActions)
    legacy.propertyActions = legacy.propertyActions.filter((action) => action.kind !== "postProcess");
  return cleaned;
}

function finite(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clampNumber(value: unknown, minimum: number, maximum: number, fallback: number) {
  return Math.max(minimum, Math.min(maximum, finite(value, fallback)));
}

function saveAsset(asset: MediaAsset | SavedMediaAsset): SavedMediaAsset {
  const { handle: _handle, initHandle: _init, fileStatus: _status, ...saved } = asset as MediaAsset;
  return structuredClone(saved);
}
function savePlugin(plugin: SavedPlugin): SavedPlugin {
  return {
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    entry: plugin.entry,
    source: structuredClone(plugin.source),
  };
}
