import { validatePropertyValue } from "../modules/module-properties";
import { isEffectKind, normalizeEffectParameters } from "../domain/effect-catalog";
import type { ProjectDocument } from "./project-document";
import { defaultSceneSettings, defaultSettings } from "../domain/editor-defaults";
import { playbackSpeed } from "../domain/clip-source-time";

function invalid(path: string): never {
  throw new Error(`プロジェクトデータが破損しています: ${path}`);
}
function record(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(path);
  return value as Record<string, unknown>;
}
function array(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) invalid(path);
  return value;
}
function number(value: unknown, path: string, min = -Infinity) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min) invalid(path);
  return value;
}
function string(value: unknown, path: string) {
  if (typeof value !== "string" || !value.trim()) invalid(path);
  return value;
}
function unique(items: unknown[], path: string, key = "id") {
  const ids = new Set<string>();
  return items.map((value, index) => {
    const item = record(value, `${path}[${index}]`);
    const id = string(item[key], `${path}[${index}].${key}`);
    if (ids.has(id)) invalid(`${path}: duplicate ${key} ${id}`);
    ids.add(id);
    return item;
  });
}
function finiteTree(value: unknown, path: string) {
  if (typeof value === "number" && !Number.isFinite(value)) invalid(path);
  if (value && typeof value === "object")
    for (const [key, child] of Object.entries(value)) finiteTree(child, `${path}.${key}`);
}

/** Validate external values before they enter typed editor code; migrate v2/v3 in this boundary. */
export function validateProject(
  value: unknown,
): Partial<ProjectDocument> & Pick<ProjectDocument, "assets" | "clips" | "background" | "settings" | "exportSettings"> {
  const source = record(value, "document");
  if (source.application !== "GfxUtl" || ![2, 3, 4].includes(source.version as number))
    throw new Error("対応していないGfxUtlプロジェクトです");
  finiteTree(source, "document");
  const assets = unique(array(source.assets, "assets"), "assets");
  const clips = unique(array(source.clips, "clips"), "clips");
  const assetIds = new Set(assets.map((asset) => asset.id));
  const clipIds = new Set(clips.map((clip) => clip.id));
  for (const asset of assets) {
    string(asset.name, "asset.name");
    if (!["video", "audio", "image", "model"].includes(asset.kind as string)) invalid("asset.kind");
    number(asset.size, "asset.size", 0);
    number(asset.duration, "asset.duration", 0);
  }
  for (const clip of clips) {
    if (!["video", "audio", "title", "object", "filter", "group"].includes(clip.kind as string)) invalid("clip.kind");
    number(clip.start, "clip.start", 0);
    number(clip.duration, "clip.duration", 0);
    number(clip.offset, "clip.offset", 0);
    number(clip.y, "clip.y");
    if (clip.assetId !== undefined && !assetIds.has(clip.assetId)) invalid("clip.assetId");
    for (const key of ["groupId", "parentId"]) {
      if (clip[key] !== undefined && (!clipIds.has(clip[key]) || clip[key] === clip.id)) invalid(`clip.${key}`);
    }
    if (clip.speed !== undefined) clip.speed = playbackSpeed(number(clip.speed, "clip.speed")) * 100;
    for (const effect of clip.effects === undefined ? [] : array(clip.effects, "clip.effects")) {
      const item = record(effect, "effect");
      if (item.kind === "module") {
        const reference = record(item.module, "effect.module");
        string(reference.moduleId, "effect.module.moduleId");
        string(reference.exportId, "effect.module.exportId");
        for (const value of Object.values(record(item.params, "effect.params"))) number(value, "effect.params");
        if (item.values !== undefined) validatePropertyValue(record(item.values, "effect.values"));
        continue;
      }
      if (!isEffectKind(item.kind)) invalid("effect.kind");
      try {
        item.params = normalizeEffectParameters(item.kind, record(item.params, "effect.params"));
      } catch {
        invalid("effect.params");
      }
    }
    if (clip.geometry !== undefined) {
      const geometry = record(clip.geometry, "clip.geometry");
      if (geometry.kind === "module") {
        const reference = record(geometry.module, "geometry.module");
        string(reference.moduleId, "geometry.module.moduleId");
        string(reference.exportId, "geometry.module.exportId");
        if (geometry.values !== undefined) validatePropertyValue(record(geometry.values, "geometry.values"));
        if (geometry.params !== undefined)
          for (const value of Object.values(record(geometry.params, "geometry.params")))
            number(value, "geometry.params");
      }
    }
    for (const keyframe of clip.keyframes === undefined ? [] : array(clip.keyframes, "clip.keyframes")) {
      const item = record(keyframe, "keyframe");
      number(item.time, "keyframe.time", 0);
      number(item.value, "keyframe.value");
      if (
        typeof item.property !== "string" ||
        !["step", "linear", "smooth", "bezier"].includes(item.interpolation as string)
      )
        invalid("keyframe");
    }
    for (const key of ["effects", "masks", "keyframes", "propertyActions", "modelAnimationLayers"]) {
      if (clip[key] !== undefined) unique(array(clip[key], `clip.${key}`), `clip.${key}`);
    }
  }
  // A parent cycle cannot be rendered as a scene graph.
  const byId = new Map(clips.map((clip) => [clip.id, clip]));
  for (const clip of clips)
    for (const key of ["parentId", "groupId"]) {
      const seen = new Set<unknown>([clip.id]);
      let parent = clip[key];
      while (parent !== undefined) {
        if (seen.has(parent)) invalid(`clip.${key}: cycle`);
        seen.add(parent);
        parent = byId.get(parent)?.[key];
      }
    }
  if (source.fonts !== undefined)
    for (const font of unique(array(source.fonts, "fonts"), "fonts", "postscriptName")) {
      for (const key of ["fullName", "family", "style"]) string(font[key], `font.${key}`);
    }
  if (source.plugins !== undefined)
    for (const plugin of unique(array(source.plugins, "plugins"), "plugins")) {
      string(plugin.name, "plugin.name");
      string(plugin.entry, "plugin.entry");
      if (plugin.source !== undefined) {
        const origin = record(plugin.source, "plugin.source");
        if (origin.kind !== "github" || typeof origin.ref !== "string" || typeof origin.path !== "string")
          invalid("plugin.source");
        string(origin.repository, "plugin.source.repository");
      }
    }
  const background = record(source.background, "background");
  const scene = record(background.scene, "background.scene");
  const camera = record(scene.camera, "scene.camera");
  for (const key of ["position", "target"]) {
    const values = array(camera[key], `camera.${key}`);
    if (values.length !== 3) invalid(`camera.${key}`);
    values.forEach((value) => number(value, `camera.${key}`));
  }
  const settings = record(source.settings, "settings");
  for (const key of ["ramPreviewEnabled", "autoKeyEnabled"])
    if (settings[key] !== undefined && typeof settings[key] !== "boolean") invalid(`settings.${key}`);
  if (settings.audioChannels !== undefined && !["mono", "stereo"].includes(settings.audioChannels as string))
    invalid("settings.audioChannels");
  if (settings.ramPreviewMaxBytes !== undefined) number(settings.ramPreviewMaxBytes, "settings.ramPreviewMaxBytes", 1);
  const exportSettings = record(source.exportSettings, "exportSettings");
  if (!["mp4", "mov", "cmaf", "webm"].includes(exportSettings.format as string)) invalid("exportSettings.format");
  for (const key of ["width", "height", "fps", "bitrate", "audioBitrate"])
    number(exportSettings[key], `exportSettings.${key}`, 0);
  const normalizedScene = {
    ...structuredClone(defaultSceneSettings),
    ...scene,
    background: { ...defaultSceneSettings.background, ...record(scene.background, "scene.background") },
    camera: { ...defaultSceneSettings.camera, ...camera },
    renderer: { ...defaultSceneSettings.renderer, ...record(scene.renderer, "scene.renderer") },
  };
  if (scene.cameras !== undefined) unique(array(scene.cameras, "scene.cameras"), "scene.cameras");
  unique(array(scene.lights, "scene.lights"), "scene.lights");
  if (source.markers !== undefined)
    for (const marker of unique(array(source.markers, "markers"), "markers")) {
      number(marker.time, "marker.time", 0);
      string(marker.label, "marker.label");
      string(marker.color, "marker.color");
    }
  return {
    ...source,
    assets,
    clips,
    background: { ...background, scene: normalizedScene },
    settings: { ...defaultSettings, ...settings },
    exportSettings,
  } as unknown as ReturnTypeShape;
}

type ReturnTypeShape = Partial<ProjectDocument> &
  Pick<ProjectDocument, "assets" | "clips" | "background" | "settings" | "exportSettings">;
