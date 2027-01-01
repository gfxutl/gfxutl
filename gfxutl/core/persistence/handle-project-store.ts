import { writeIndexedRecord, writeAutosave } from "./atomic-records";
import { decodeProjectDocument } from "../project/project-document";
import { del, get, set } from "idb-keyval";
import type { MediaAsset, TimelineClip } from "../domain/editor-types";
import type { ProjectDocument } from "../project/project-document";

const INDEX_KEY = "gfxutl:file-handles:index:v1";
const RECORD_PREFIX = "gfxutl:file-handle:v1:";
const DIRECTORY_KEY = "gfxutl:media-directory:v1";
const AUTOSAVE_KEY = "gfxutl:project-autosave:v1";
const AUTOSAVE_HISTORY_KEY = "gfxutl:project-autosave-history:v1";
const PLUGIN_INDEX_KEY = "gfxutl:plugin-directories:index:v1";
const PLUGIN_PREFIX = "gfxutl:plugin-directory:v1:";

export interface HandleProjectRecord {
  version: 1 | 2 | 3;
  asset: Omit<MediaAsset, "handle" | "initHandle">;
  handle: FileSystemFileHandle;
  initHandle?: FileSystemFileHandle;
  clips?: TimelineClip[];
  project?: Omit<ProjectDocument, "assets" | "clips">;
  savedAt: number;
}

export async function loadHandleProjects() {
  const ids = (await get<string[]>(INDEX_KEY)) ?? [];
  const records = await Promise.all(ids.map((id) => get<HandleProjectRecord>(`${RECORD_PREFIX}${id}`)));
  return records.filter((record): record is HandleProjectRecord => Boolean(record?.handle && record.asset));
}

export async function saveHandleProject(asset: MediaAsset) {
  if (!asset.handle) return;
  const { handle, initHandle, ...serializableAsset } = asset;
  const record: HandleProjectRecord = {
    version: 3,
    asset: serializableAsset,
    handle,
    initHandle,
    // The autosave is the single source of truth for project data. Duplicating
    // the complete timeline in every handle record made startup I/O grow with
    // both asset count and project size.
    savedAt: Date.now(),
  };
  await writeIndexedRecord(INDEX_KEY, `${RECORD_PREFIX}${asset.id}`, asset.id, record);
}

export async function removeHandleProject(assetId: string) {
  await writeIndexedRecord(INDEX_KEY, `${RECORD_PREFIX}${assetId}`, assetId, undefined, true);
}

export async function saveMediaDirectory(handle: FileSystemDirectoryHandle) {
  await set(DIRECTORY_KEY, handle);
}

export async function loadMediaDirectory() {
  return await get<FileSystemDirectoryHandle>(DIRECTORY_KEY);
}

export async function clearMediaDirectory() {
  await del(DIRECTORY_KEY);
}

export async function saveAutosaveProject(project: ProjectDocument) {
  await writeAutosave(AUTOSAVE_KEY, AUTOSAVE_HISTORY_KEY, project);
}

export async function loadAutosaveProject() {
  const value = await get<unknown>(AUTOSAVE_KEY);
  return value === undefined ? undefined : decodeProjectDocument(value);
}

export async function loadAutosaveHistory() {
  return (await get<ProjectDocument[]>(AUTOSAVE_HISTORY_KEY)) ?? [];
}

export async function savePluginDirectory(pluginId: string, handle: FileSystemDirectoryHandle) {
  await writeIndexedRecord(PLUGIN_INDEX_KEY, `${PLUGIN_PREFIX}${pluginId}`, pluginId, handle);
}

export async function loadPluginDirectory(pluginId: string) {
  return await get<FileSystemDirectoryHandle>(`${PLUGIN_PREFIX}${pluginId}`);
}

export async function removePluginDirectory(pluginId: string) {
  await writeIndexedRecord(PLUGIN_INDEX_KEY, `${PLUGIN_PREFIX}${pluginId}`, pluginId, undefined, true);
}
