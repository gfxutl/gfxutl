import { findTimelinePlayheadAlignment, timelineClipHeight } from "../../core/interface";
import type { SceneKeyframe, TimelineClip } from "../../core/interface";

export const MIN_WORKSPACE_HEIGHT = 720;

export const BASE_PX_PER_SECOND = 26;

export const MIN_CLIP_WIDTH = 34;

export const TIME_RULER_HEIGHT = 24;

export type GroupResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export type TimelineEdge = "start" | "end";

export type TimelineHorizontalTargetEdge = TimelineEdge | "playhead";

export type TimelineVerticalEdge = "top" | "center" | "bottom";

export interface HorizontalAlignmentSuggestion {
  axis: "x";
  x: number;
  top: number;
  height: number;
  targetId: string;
  movingEdge: TimelineEdge;
  targetEdge: TimelineHorizontalTargetEdge;
}

export interface VerticalAlignmentSuggestion {
  axis: "y";
  y: number;
  left: number;
  width: number;
  targetId: string;
  movingEdge: TimelineVerticalEdge;
  targetEdge: TimelineVerticalEdge;
}

export type AlignmentSuggestion = HorizontalAlignmentSuggestion | VerticalAlignmentSuggestion;

export interface CameraKeyframeGroup {
  time: number;
  keyframes: SceneKeyframe[];
}

export function isVisualClip(clip: TimelineClip) {
  return clip.kind === "video" || clip.kind === "title" || clip.kind === "object" || clip.kind === "filter";
}

export function zoomAnchorScrollLeft(
  time: number,
  pointerX: number,
  zoom: number,
  duration: number,
  viewportWidth: number,
) {
  const desired = time * BASE_PX_PER_SECOND * zoom - pointerX;
  const maximum = Math.max(0, duration * BASE_PX_PER_SECOND * zoom + 160 - viewportWidth);
  return Math.max(0, Math.min(maximum, desired));
}

export function findTimelineAlignment(
  candidate: { start: number; duration: number; y: number; height: number },
  clips: readonly TimelineClip[],
  excludedIds: ReadonlySet<string>,
  pxPerSecond: number,
  verticalZoom: number,
  movingEdges: readonly TimelineEdge[] = ["start", "end"],
  movingVerticalEdges: readonly TimelineVerticalEdge[] = ["top", "center", "bottom"],
  playheadTime?: number,
) {
  const movingWidth = Math.max(MIN_CLIP_WIDTH, candidate.duration * pxPerSecond);
  const movingEnd = candidate.start + candidate.duration;
  const movingBottom = candidate.y + candidate.height;
  const threshold = 9;
  let bestHorizontal: {
    distance: number;
    start: number;
    time: number;
    suggestion: HorizontalAlignmentSuggestion;
  } | null = null;
  let bestVertical: { distance: number; y: number; suggestion: VerticalAlignmentSuggestion } | null = null;
  const movingVerticalPositions: Record<TimelineVerticalEdge, number> = {
    top: candidate.y,
    center: candidate.y + candidate.height / 2,
    bottom: movingBottom,
  };
  for (const target of clips) {
    if (excludedIds.has(target.id)) continue;
    const targetHeight = timelineClipHeight(target);
    const targetBottom = target.y + targetHeight;
    const targetEnd = target.start + target.duration;
    const verticalGap = Math.max(0, target.y - movingBottom, candidate.y - (target.y + targetHeight));
    if (verticalGap <= movingWidth) {
      const targetEdges: Array<[TimelineEdge, number]> = [
        ["start", target.start],
        ["end", target.start + target.duration],
      ];
      for (const movingEdge of movingEdges) {
        const movingTime = movingEdge === "start" ? candidate.start : candidate.start + candidate.duration;
        for (const [targetEdge, targetTime] of targetEdges) {
          const distance = Math.abs(targetTime - movingTime) * pxPerSecond;
          if (distance > threshold || (bestHorizontal && distance >= bestHorizontal.distance)) continue;
          const start = movingEdge === "start" ? targetTime : targetTime - candidate.duration;
          if (start < 0) continue;
          const top = Math.min(candidate.y, target.y);
          const bottom = Math.max(movingBottom, targetBottom);
          bestHorizontal = {
            distance,
            start,
            time: targetTime,
            suggestion: {
              axis: "x",
              x: targetTime * pxPerSecond,
              top,
              height: Math.max(1, bottom - top),
              targetId: target.id,
              movingEdge,
              targetEdge,
            },
          };
        }
      }
    }

    const horizontalGap = Math.max(0, target.start - movingEnd, candidate.start - targetEnd) * pxPerSecond;
    const targetWidth = Math.max(MIN_CLIP_WIDTH, target.duration * pxPerSecond);
    if (horizontalGap > Math.max(movingWidth, targetWidth)) continue;
    const targetVerticalPositions: Record<TimelineVerticalEdge, number> = {
      top: target.y,
      center: target.y + targetHeight / 2,
      bottom: targetBottom,
    };
    for (const movingEdge of movingVerticalEdges) {
      for (const targetEdge of ["top", "center", "bottom"] as const) {
        const targetY = targetVerticalPositions[targetEdge];
        const distance = Math.abs(targetY - movingVerticalPositions[movingEdge]) * verticalZoom;
        if (distance > threshold || (bestVertical && distance >= bestVertical.distance)) continue;
        const y =
          targetY - (movingEdge === "top" ? 0 : movingEdge === "center" ? candidate.height / 2 : candidate.height);
        if (y < 0) continue;
        const left = Math.min(candidate.start, target.start) * pxPerSecond;
        const right = Math.max(movingEnd, targetEnd) * pxPerSecond;
        bestVertical = {
          distance,
          y,
          suggestion: {
            axis: "y",
            y: targetY,
            left,
            width: Math.max(1, right - left),
            targetId: target.id,
            movingEdge,
            targetEdge,
          },
        };
      }
    }
  }
  if (playheadTime !== undefined) {
    const playheadAlignment = findTimelinePlayheadAlignment(
      candidate,
      playheadTime,
      pxPerSecond,
      movingEdges,
      threshold,
    );
    if (playheadAlignment && (!bestHorizontal || playheadAlignment.distance < bestHorizontal.distance)) {
      bestHorizontal = {
        distance: playheadAlignment.distance,
        start: playheadAlignment.start,
        time: playheadAlignment.time,
        suggestion: {
          axis: "x",
          x: playheadAlignment.time * pxPerSecond,
          top: candidate.y,
          height: Math.max(1, candidate.height),
          targetId: "playhead",
          movingEdge: playheadAlignment.movingEdge,
          targetEdge: "playhead",
        },
      };
    }
  }
  if (!bestHorizontal && !bestVertical) return null;
  return {
    start: bestHorizontal?.start,
    time: bestHorizontal?.time,
    y: bestVertical?.y,
    suggestions: [bestHorizontal?.suggestion, bestVertical?.suggestion].filter(
      (suggestion): suggestion is AlignmentSuggestion => Boolean(suggestion),
    ),
  };
}

export function timelineNestingDepths(clips: readonly TimelineClip[]) {
  const clipsById = new Map(clips.map((clip) => [clip.id, clip]));
  const depths = new Map<string, number>();
  const depthOf = (clip: TimelineClip, visiting = new Set<string>()): number => {
    const cached = depths.get(clip.id);
    if (cached !== undefined) return cached;
    if (!clip.groupId || visiting.has(clip.id)) return 0;
    const parent = clipsById.get(clip.groupId);
    if (!parent || parent.kind !== "group") return 0;
    visiting.add(clip.id);
    const depth = depthOf(parent, visiting) + 1;
    visiting.delete(clip.id);
    depths.set(clip.id, depth);
    return depth;
  };
  for (const clip of clips) depths.set(clip.id, depthOf(clip));
  return depths;
}
