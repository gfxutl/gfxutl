import { evaluateClipNumber } from "../../core/domain/keyframe-interpolation";
import { playbackSpeed, clipSourceTime } from "../../core/domain/clip-source-time";

import { useEffect, useRef } from "react";

import type { MediaAsset, TimelineClip } from "../../core/interface";

import {
  getTimelineThumbnailCanvas,
  thumbnailRetryDelay,
  isAbortError,
  timelineThumbnailSampleStep,
} from "./thumbnail-cache";
export function TimelineMediaStrip({
  asset,
  clip,
  width,
  height,
  pxPerSecond,
  fps,
  viewport,
  controller,
}: {
  asset: MediaAsset;
  clip: TimelineClip;
  width: number;
  height: number;
  pxPerSecond: number;
  fps: number;
  viewport: { scrollLeft: number; width: number };
  controller: import("../../core/interface").EditorController;
}) {
  const clipLeft = clip.start * pxPerSecond;
  const visibleStart = Math.max(0, viewport.scrollLeft - clipLeft);
  const visibleEnd = Math.min(width, viewport.scrollLeft + viewport.width - clipLeft);
  if (visibleEnd <= visibleStart || viewport.width <= 0)
    return <div className="frame-strip timeline-media-strip" data-thumbnail-source={asset.kind} />;

  // Power-of-two time steps form a nested sampling grid. Increasing zoom keeps
  // every existing even sample and requests only the newly exposed odd samples.
  const stripPxPerSecond = width / Math.max(0.000001, clip.duration);
  const sampleStep = timelineThumbnailSampleStep(stripPxPerSecond, fps);
  const first = Math.max(0, Math.floor(visibleStart / stripPxPerSecond / sampleStep) - 1);
  const sampleCount = Math.max(1, Math.ceil(clip.duration / sampleStep));
  const last = Math.min(sampleCount, Math.ceil(visibleEnd / stripPxPerSecond / sampleStep) + 1);
  const tiles = Array.from({ length: Math.max(0, last - first) }, (_, index) => {
    const sampleIndex = first + index;
    const localTime = Math.min(clip.duration, sampleIndex * sampleStep);
    const left = localTime * stripPxPerSecond;
    const tileWidth = Math.max(1, Math.min(sampleStep * stripPxPerSecond, width - left));
    const speed = playbackSpeed(evaluateTimelineSpeed(clip, localTime));
    const sourceTime =
      asset.kind === "image"
        ? 0
        : Math.max(
            0,
            Math.min(
              Math.max(0, asset.duration - 0.001),
              clipSourceTime({ ...clip, speed: speed * 100 }, clip.start + localTime),
            ),
          );
    return { localTime, left, width: tileWidth, sourceTime };
  });

  return (
    <div className="frame-strip timeline-media-strip" data-thumbnail-source={asset.kind}>
      {tiles.map((tile) => (
        <TimelineThumbnailCanvas
          key={tile.localTime.toFixed(9)}
          assetId={asset.id}
          assetRevision={`${asset.size}:${asset.lastModified}`}
          sourceTime={tile.sourceTime}
          left={tile.left}
          width={tile.width}
          height={height}
          enabled={!asset.fileStatus || asset.fileStatus === "ready"}
          controller={controller}
        />
      ))}
    </div>
  );
}

export function TimelineThumbnailCanvas({
  assetId,
  assetRevision,
  sourceTime,
  left,
  width,
  height,
  enabled,
  controller,
}: {
  assetId: string;
  assetRevision: string;
  sourceTime: number;
  left: number;
  width: number;
  height: number;
  enabled: boolean;
  controller: import("../../core/interface").EditorController;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const abortController = new AbortController();
    void (async () => {
      for (let attempt = 0; attempt < 3 && !cancelled; attempt++) {
        try {
          const source = await getTimelineThumbnailCanvas(
            controller,
            assetId,
            assetRevision,
            sourceTime,
            height,
            abortController.signal,
          );
          if (cancelled) return;
          const canvas = canvasRef.current;
          const context = canvas?.getContext("2d");
          if (!canvas || !context) return;
          canvas.width = source.width;
          canvas.height = source.height;
          context.drawImage(source, 0, 0);
          canvas.dataset.thumbnailReady = "true";
          delete canvas.dataset.thumbnailError;
          return;
        } catch (error) {
          if (cancelled || abortController.signal.aborted || isAbortError(error)) return;
          const canvas = canvasRef.current;
          if (canvas) canvas.dataset.thumbnailError = error instanceof Error ? error.message : String(error);
          if (attempt === 2) return;
          await thumbnailRetryDelay(120 * 2 ** attempt, abortController.signal).catch(() => undefined);
        }
      }
    })();
    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [assetId, assetRevision, controller, enabled, height, sourceTime]);

  return <canvas ref={canvasRef} style={{ left, width }} data-source-time={sourceTime.toFixed(6)} aria-hidden="true" />;
}

export function evaluateTimelineSpeed(clip: TimelineClip, localTime: number) {
  return evaluateClipNumber(clip, "speed", clip.start + localTime, clip.speed ?? 100);
}
