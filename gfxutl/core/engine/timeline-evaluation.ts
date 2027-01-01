import { interpolateKeyframeTrack } from "../domain/keyframe-interpolation";

import * as THREE from "three/webgpu";

import type {
  ClipEffect,
  ClipKeyframe,
  RenderClip,
  RenderFilter,
  SceneKeyframe,
  SceneObjectSpec,
  SceneSettings,
} from "../protocol/engine-protocol";

import { classifyFilterRegion } from "./filter-region-nodes";
import { isNeutralClipEffect } from "./effect-optimization";
import { cameraForTime, clipTransitionGain } from "../domain/sequencer-state";

export const clipKeyframeTrackCache = new WeakMap<object, Map<string, ClipKeyframe[]>>();

export const sceneKeyframeTrackCache = new WeakMap<object, Map<string, SceneKeyframe[]>>();

export function evaluateClipsAtTime(clips: RenderClip[], time: number) {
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

export function keyframeTracksFor(source: object, keyframes: readonly ClipKeyframe[]) {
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

export function evaluateClipAtTime(clip: RenderClip, timelineTime: number) {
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
  const transition = clipTransitionGain(clip, localTime);
  evaluated.opacity *= transition;
  const properties = keyframeTracksFor(clip, clip.keyframes);
  for (const [property, keys] of properties) {
    // THREE-OPT: tracks are sorted once and searched without reverse-array allocations.
    const value = interpolateKeyframeTrack(keys, localTime);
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

export function applyRenderFilters(source: RenderClip, timelineTime: number) {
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

export function evaluateFilter(filter: RenderFilter, timelineTime: number) {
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

export function applyEffectsToFilteredSceneObject(object: SceneObjectSpec, effects: ClipEffect[]) {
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

export function setAnimatedClipProperty(clip: RenderClip & Record<string, unknown>, property: string, value: number) {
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

export function animatedNumber(value: object, property: string, fallback: number) {
  const result = (value as Record<string, unknown>)[property];
  return typeof result === "number" ? result : fallback;
}

export function evaluateSceneSettingsAtTime(settings: SceneSettings, time: number) {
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
    const value = interpolateKeyframeTrack(keys, time);
    setAnimatedSceneProperty(evaluated, property, value);
  }
  return evaluated;
}

export function setAnimatedSceneProperty(settings: SceneSettings, property: string, value: number) {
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
