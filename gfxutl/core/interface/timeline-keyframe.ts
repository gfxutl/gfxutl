import type { MediaAsset, TimelineClip } from "../domain/editor-types";

export function resolveTimelineKeyframeTime(
  requestedTime: number,
  duration: number,
  fps: number,
  snapEnabled: boolean,
) {
  const safeDuration = Math.max(0, Number.isFinite(duration) ? duration : 0);
  const clamped = Math.max(0, Math.min(safeDuration, Number.isFinite(requestedTime) ? requestedTime : 0));
  if (!snapEnabled) return clamped;
  const frameRate = Math.max(1, Number.isFinite(fps) ? fps : 1);
  return Math.max(0, Math.min(safeDuration, Math.round(clamped * frameRate) / frameRate));
}

export function createEmptyTimelineKeyframe(id: string, time: number) {
  return { id, property: "" as const, time, value: 0, interpolation: "smooth" as const };
}

export function shouldScaleTimelineKeyframesWithDuration(
  clip: Pick<TimelineClip, "kind">,
  asset?: Pick<MediaAsset, "kind">,
) {
  return (
    clip.kind !== "video" &&
    clip.kind !== "audio" &&
    asset?.kind !== "video" &&
    asset?.kind !== "audio" &&
    asset?.kind !== "image"
  );
}

export function scaleTimelineKeyframeTimes<T extends { time: number }>(
  keyframes: T[] | undefined,
  previousDuration: number,
  nextDuration: number,
) {
  if (!keyframes || previousDuration === nextDuration) return keyframes;
  const safePreviousDuration = Math.max(0, Number.isFinite(previousDuration) ? previousDuration : 0);
  const safeNextDuration = Math.max(0, Number.isFinite(nextDuration) ? nextDuration : 0);
  if (safePreviousDuration === 0) return keyframes;
  const ratio = safeNextDuration / safePreviousDuration;
  return keyframes.map((keyframe) => ({
    ...keyframe,
    time: Math.max(0, Math.min(safeNextDuration, keyframe.time * ratio)),
  }));
}
