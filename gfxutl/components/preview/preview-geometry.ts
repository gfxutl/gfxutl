import { interpolateKeyframeTrack } from "../../core/domain/keyframe-interpolation";

import { type CSSProperties } from "react";
import { textLetterSpacingDistance } from "../../core/interface";
import type { TimelineClip, TransformHandleKind } from "../../core/interface";
import type { MediaAsset } from "../../core/interface";

import { croppedPlaneGeometry } from "../../core/protocol/preview-crop";

export interface PreviewObjectBounds {
  clip: TimelineClip;
  x: number;
  y: number;
  width: number;
  height: number;
  fullWidth: number;
  fullHeight: number;
  rotation: number;
}

export interface PreviewPointerStart {
  button: number;
  pointerId: number;
  clientX: number;
  clientY: number;
}

export function animatedClip(clip: TimelineClip, timelineTime: number): TimelineClip {
  if (!clip.keyframes?.length) return clip;
  const result = { ...clip };
  const localTime = Math.max(0, Math.min(clip.duration, timelineTime - clip.start));
  for (const property of new Set(clip.keyframes.map((keyframe) => keyframe.property))) {
    if (!property) continue;
    const keys = clip.keyframes.filter((keyframe) => keyframe.property === property).sort((a, b) => a.time - b.time);
    const value = interpolateKeyframeTrack(keys, localTime);
    (result as unknown as Record<string, unknown>)[property] = value;
  }
  return result;
}

export function previewBounds(
  clip: TimelineClip,
  asset?: MediaAsset,
  filterSize = { width: 16, height: 9 },
): PreviewObjectBounds {
  const scale = Math.max(0.001, (clip.scale ?? 100) / 100);
  let baseWidth = 2.5;
  let baseHeight = 2.5;
  if (clip.kind === "filter") {
    baseWidth = filterSize.width;
    baseHeight = filterSize.height;
  } else if (clip.kind === "title") {
    const size = clip.fontSize ?? 1.2;
    const lines = (clip.text ?? clip.name).split("\n");
    baseWidth = Math.max(
      0.35,
      ...lines.map((line) => {
        const characterCount = [...line].length;
        return (
          characterCount * size * 0.62 +
          Math.max(0, characterCount - 1) * textLetterSpacingDistance(size, clip.letterSpacing)
        );
      }),
    );
    baseHeight = Math.max(size, lines.length * size * 1.25);
  } else if (clip.kind === "object") {
    const args = clip.geometry?.args ?? [];
    if (clip.particleSystem) baseWidth = baseHeight = clip.particleSystem.spread * 2;
    else if (clip.geometry?.kind === "box" || clip.geometry?.kind === "plane") [baseWidth = 2, baseHeight = 2] = args;
    else if (clip.geometry?.kind === "sphere") baseWidth = baseHeight = (args[0] ?? 1) * 2;
    else if (clip.geometry?.kind === "torus" || clip.geometry?.kind === "torusKnot")
      baseWidth = baseHeight = ((args[0] ?? 1) + (args[1] ?? 0.3)) * 2;
  } else if (asset?.width && asset.height) {
    const aspect = asset.width / asset.height;
    if (aspect >= 15.4 / 8.6) {
      baseWidth = 15.4;
      baseHeight = 15.4 / aspect;
    } else {
      baseWidth = 8.6 * aspect;
      baseHeight = 8.6;
    }
  }
  const scaleX = scale * ((clip.scaleX ?? 100) / 100);
  const scaleY = scale * ((clip.scaleY ?? 100) / 100);
  const crop =
    clip.kind === "video" && asset?.width && asset.height
      ? croppedPlaneGeometry(asset.width, asset.height, baseWidth, baseHeight, {
          left: clip.cropLeft ?? 0,
          right: clip.cropRight ?? 0,
          top: clip.cropTop ?? 0,
          bottom: clip.cropBottom ?? 0,
        })
      : { width: baseWidth, height: baseHeight, offsetX: 0, offsetY: 0 };
  const radians = THREE_DEGREES * (clip.rotation ?? 0);
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const localOffsetX = crop.offsetX * scaleX;
  const localOffsetY = crop.offsetY * scaleY;
  return {
    clip,
    x: (clip.positionX ?? 0) / 100 + cosine * localOffsetX + sine * localOffsetY,
    y: -(clip.positionY ?? 0) / 100 - sine * localOffsetX + cosine * localOffsetY,
    width: crop.width * scaleX,
    height: crop.height * scaleY,
    fullWidth: baseWidth * scaleX,
    fullHeight: baseHeight * scaleY,
    rotation: clip.rotation ?? 0,
  };
}

export function filterOverlayStyle(
  object: PreviewObjectBounds,
  worldWidth: number,
  worldHeight: number,
): CSSProperties {
  return {
    left: `${(0.5 + object.x / worldWidth) * 100}%`,
    top: `${(0.5 - object.y / worldHeight) * 100}%`,
    width: `${(object.width / worldWidth) * 100}%`,
    height: `${(object.height / worldHeight) * 100}%`,
    transform: `translate(-50%, -50%) rotate(${object.rotation}deg)`,
  };
}

export const THREE_DEGREES = Math.PI / 180;

export function previewWorldPoint(
  stage: HTMLElement,
  clientX: number,
  clientY: number,
  worldWidth: number,
  worldHeight: number,
) {
  const rect = stage.getBoundingClientRect();
  return {
    x: ((clientX - rect.left) / rect.width - 0.5) * worldWidth,
    y: (0.5 - (clientY - rect.top) / rect.height) * worldHeight,
  };
}

export function previewNdc(stage: HTMLElement, clientX: number, clientY: number) {
  const rect = stage.getBoundingClientRect();
  return { x: ((clientX - rect.left) / rect.width) * 2 - 1, y: 1 - ((clientY - rect.top) / rect.height) * 2 };
}

export function previewCursorClass(handle: TransformHandleKind | null, object?: PreviewObjectBounds) {
  if (handle === "rotation") return "preview-cursor-rotation";
  if (!handle) return object ? "preview-cursor-move" : "";
  const direction = { n: 0, ne: 1, e: 2, se: 3, s: 4, sw: 5, w: 6, nw: 7 }[handle];
  const rotatedDirection = (((direction + Math.round((object?.rotation ?? 0) / 45)) % 8) + 8) % 8;
  return ["preview-cursor-ns", "preview-cursor-nesw", "preview-cursor-ew", "preview-cursor-nwse"][rotatedDirection % 4];
}
