export const MIN_PLAYBACK_SPEED = 1;
export const MAX_PLAYBACK_SPEED = 1000;

/** Stored percent to source-seconds per sequence-second, shared by picture and sound. */
export function playbackSpeed(percent = 100) {
  const value = Number.isFinite(percent) ? percent : 100;
  return Math.max(MIN_PLAYBACK_SPEED, Math.min(MAX_PLAYBACK_SPEED, value)) / 100;
}

export interface TimedSourceClip {
  start: number;
  duration: number;
  offset: number;
  speed?: number;
  reverse?: boolean;
  freezeFrame?: number;
}

/** Maps sequence time to source time for preview, thumbnails, models and export. */
export function clipSourceTime(clip: TimedSourceClip, timelineTime: number, frameDuration = 1 / 30) {
  if (Number.isFinite(clip.freezeFrame)) return Math.max(0, clip.freezeFrame!);
  const speed = playbackSpeed(clip.speed);
  const local = Math.max(0, Math.min(clip.duration, timelineTime - clip.start));
  if (!clip.reverse) return Math.max(0, clip.offset + local * speed);
  const sourceDuration = Math.max(0, clip.duration * speed);
  return Math.max(
    clip.offset,
    clip.offset + sourceDuration - local * speed - Math.min(frameDuration * speed, sourceDuration),
  );
}

export function splitSourceOffsets(clip: TimedSourceClip, leftDuration: number) {
  const speed = playbackSpeed(clip.speed);
  const rightDuration = Math.max(0, clip.duration - leftDuration);
  return clip.reverse
    ? { left: clip.offset + rightDuration * speed, right: clip.offset }
    : { left: clip.offset, right: clip.offset + leftDuration * speed };
}
