import type { KeyframeProperty, TimelineClip } from "../../core/interface";
import { THREE_GEOMETRY_CATALOG } from "../../core/protocol/three-geometry-catalog";

export const GEOMETRY_OPTIONS = THREE_GEOMETRY_CATALOG;

export const THREE_RAD_TO_DEG = 180 / Math.PI;

export const BASE_KEYFRAME_PROPERTIES: Array<[KeyframeProperty, string]> = [
  ["positionX", "位置 X"],
  ["positionY", "位置 Y"],
  ["positionZ", "位置 Z"],
  ["scale", "スケール"],
  ["scaleX", "横幅"],
  ["scaleY", "高さ"],
  ["rotation", "回転 Z"],
  ["rotationX", "回転 X"],
  ["rotationY", "回転 Y"],
  ["opacity", "不透明度"],
];

export function isVisualClip(clip: TimelineClip) {
  return clip.kind === "video" || clip.kind === "title" || clip.kind === "object" || clip.kind === "filter";
}
