import type { ClipKeyframe, KeyframeProperty, SceneKeyframe } from "./render-types";
import type { TimelineClip } from "./editor-types";
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function cubicBezierAt(easing: ClipKeyframe["easing"], x: number) {
  const { x1, y1, x2, y2 } = easing ?? { x1: 0.33, y1: 0, x2: 0.67, y2: 1 };
  let t = x;
  for (let index = 0; index < 6; index++) {
    const inverse = 1 - t;
    const estimate = 3 * inverse * inverse * t * x1 + 3 * inverse * t * t * x2 + t * t * t;
    const derivative = 3 * inverse * inverse * x1 + 6 * inverse * t * (x2 - x1) + 3 * t * t * (1 - x2);
    if (Math.abs(derivative) < 0.000001) break;
    t = Math.max(0, Math.min(1, t - (estimate - x) / derivative));
  }
  const inverse = 1 - t;
  return 3 * inverse * inverse * t * y1 + 3 * inverse * t * t * y2 + t * t * t;
}

export function interpolateKeyframeTrack(
  keys: readonly Pick<ClipKeyframe, "time" | "value" | "interpolation" | "easing">[],
  localTime: number,
) {
  if (!keys.length) throw new Error("Cannot interpolate an empty keyframe track");
  const rightIndex = keyframeRightIndex(keys, localTime);
  const right = keys[rightIndex];
  const left = keys[Math.max(0, right.time > localTime ? rightIndex - 1 : rightIndex)];
  if (right === left || left.interpolation === "step") return left.value;
  let alpha = clamp((localTime - left.time) / Math.max(0.000001, right.time - left.time), 0, 1);
  if (left.interpolation === "smooth") alpha = alpha * alpha * (3 - 2 * alpha);
  else if (left.interpolation === "bezier") alpha = cubicBezierAt(left.easing, alpha);
  return left.value + (right.value - left.value) * alpha;
}

export function evaluateClipNumber(
  clip: TimelineClip,
  property: KeyframeProperty,
  timelineTime: number,
  fallback: number,
) {
  const keys = (clip.keyframes ?? [])
    .filter((keyframe) => keyframe.property === property)
    .sort((a, b) => a.time - b.time);
  if (!keys.length) return fallback;
  const localTime = Math.max(0, Math.min(clip.duration, timelineTime - clip.start));
  return interpolateKeyframeTrack(keys, localTime);
}

export function evaluateSceneNumber(
  keyframes: readonly SceneKeyframe[],
  property: string,
  time: number,
  fallback: number,
) {
  const keys = keyframes.filter((keyframe) => keyframe.property === property).sort((a, b) => a.time - b.time);
  if (!keys.length) return fallback;
  return interpolateKeyframeTrack(keys, time);
}

export function keyframeRightIndex(keys: readonly { time: number }[], time: number) {
  let low = 0;
  let high = keys.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (keys[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return Math.min(low, keys.length - 1);
}
