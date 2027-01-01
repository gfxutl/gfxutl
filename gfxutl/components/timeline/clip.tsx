import {
  Cube16Regular,
  Eye16Regular as Eye,
  EyeOff16Regular as EyeOff,
  Filter16Regular,
  FolderList16Regular,
  MusicNote216Regular,
  SpeakerMute16Regular as SpeakerMute,
  TextT12Regular,
  VideoClip16Regular,
} from "@fluentui/react-icons";

import { memo, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  clipWaveformPeaks,
  MIN_GROUP_HEIGHT,
  timelineClipHeight,
  timelineGroupHeight,
  timelineGroupDescendants,
} from "../../core/interface";
import type { MediaAsset, TimelineClip } from "../../core/interface";
import { useI18n } from "../../core/i18n";
import {
  constrainTimelineDrag,
  resolveTimelineDragAxis,
  type TimelineDragAxis,
} from "../../core/interface/timeline-drag";

import { TimelineMediaStrip } from "./media-strip";
import {
  MIN_CLIP_WIDTH,
  TIME_RULER_HEIGHT,
  GroupResizeEdge,
  TimelineEdge,
  TimelineVerticalEdge,
  AlignmentSuggestion,
  isVisualClip,
  findTimelineAlignment,
} from "./layout";
export function requestPreviewAction(action: "popout" | "fullscreen") {
  window.dispatchEvent(new CustomEvent("gfxutl:preview-action", { detail: action }));
}

export const Clip = memo(
  function Clip({
    clip,
    asset,
    waveformPeaks,
    pxPerSecond,
    verticalZoom,
    timelineViewport,
    selected,
    durationResizable,
    childCount,
    nestingDepth,
    fps,
    snapEnabled,
    onAlignmentSuggestions,
    controller,
  }: {
    clip: TimelineClip;
    asset?: MediaAsset;
    waveformPeaks?: number[];
    pxPerSecond: number;
    verticalZoom: number;
    timelineViewport: { scrollLeft: number; scrollTop: number; width: number; height: number };
    selected: boolean;
    durationResizable: boolean;
    childCount: number;
    nestingDepth: number;
    fps: number;
    snapEnabled: boolean;
    onAlignmentSuggestions: (suggestions: AlignmentSuggestion[]) => void;
    controller: import("../../core/interface").EditorController;
  }) {
    const { t } = useI18n();
    const [dragging, setDragging] = useState(false);
    const [resizing, setResizing] = useState(false);
    const drag = useRef<{
      pointerId: number;
      anchorId: string;
      startX: number;
      startY: number;
      originalStart: number;
      originalY: number;
      lastStart: number;
      lastY: number;
      axis: TimelineDragAxis | null;
      duplicateOnDrag: boolean;
      duplicated: boolean;
    } | null>(null);
    const visual = isVisualClip(clip);
    const muted =
      clip.muted === true || ((clip.kind === "video" || clip.kind === "audio") && (clip.volume ?? 0) <= -60);
    const clipWidth = Math.max(MIN_CLIP_WIDTH, clip.duration * pxPerSecond);
    const clipHeight = timelineClipHeight(clip) * verticalZoom;
    const waveformBarCount = Math.max(8, Math.min(512, Math.floor((clipWidth - 6) / 4)));
    const displayedWaveformPeaks = useMemo(
      () =>
        waveformPeaks?.length && asset
          ? clipWaveformPeaks(waveformPeaks, asset.duration, clip, waveformBarCount)
          : Array.from({ length: waveformBarCount }, () => 0.08),
      [asset, clip.duration, clip.offset, clip.speed, waveformBarCount, waveformPeaks],
    );
    const viewportTop = Math.max(0, timelineViewport.scrollTop - TIME_RULER_HEIGHT);
    const verticallyVisible =
      clip.y * verticalZoom < viewportTop + timelineViewport.height && clip.y * verticalZoom + clipHeight > viewportTop;

    const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || clip.locked) return;
      event.preventDefault();
      event.stopPropagation();
      drag.current = {
        pointerId: event.pointerId,
        anchorId: clip.id,
        startX: event.clientX,
        startY: event.clientY,
        originalStart: clip.start,
        originalY: clip.y,
        lastStart: clip.start,
        lastY: clip.y,
        axis: null,
        duplicateOnDrag: event.ctrlKey,
        duplicated: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      if ((event.shiftKey || event.ctrlKey || event.metaKey) && !selected) controller.selectClip(clip.id, true);
      else if (!selected) controller.selectClip(clip.id);
      setDragging(true);
    };

    const dragClip = (event: ReactPointerEvent<HTMLButtonElement>) => {
      const active = drag.current;
      if (!active || active.pointerId !== event.pointerId) return;
      const pointerDeltaX = event.clientX - active.startX;
      const pointerDeltaY = event.clientY - active.startY;
      if (active.duplicateOnDrag && !active.duplicated) {
        if (Math.hypot(pointerDeltaX, pointerDeltaY) < 4) return;
        const duplicateId = controller.duplicateSelectionForDrag(clip.id);
        if (!duplicateId) return;
        active.anchorId = duplicateId;
        active.duplicated = true;
      }
      active.axis = resolveTimelineDragAxis(pointerDeltaX, pointerDeltaY, active.axis, event.shiftKey);
      const constrained = constrainTimelineDrag(pointerDeltaX, pointerDeltaY, active.axis);
      const rawStart = active.originalStart + constrained.deltaX / pxPerSecond;
      const rawY = Math.max(0, active.originalY + constrained.deltaY / verticalZoom);
      const snapshot = controller.getSnapshot();
      const excludedIds = timelineGroupDescendants(
        snapshot.clips,
        snapshot.selectedClipIds.includes(active.anchorId) ? snapshot.selectedClipIds : [active.anchorId],
      );
      const alignment = findTimelineAlignment(
        { start: Math.max(0, rawStart), duration: clip.duration, y: rawY, height: timelineClipHeight(clip) },
        snapshot.clips,
        excludedIds,
        pxPerSecond,
        verticalZoom,
        active.axis === "vertical" ? [] : ["start", "end"],
        active.axis === "horizontal" ? [] : ["top", "center", "bottom"],
      );
      onAlignmentSuggestions(alignment?.suggestions ?? []);
      active.lastStart = Math.max(
        0,
        !snapEnabled || event.shiftKey
          ? rawStart
          : alignment?.start !== undefined
            ? alignment.start
            : Math.round(rawStart * fps) / fps,
      );
      active.lastY = !snapEnabled || event.shiftKey ? rawY : (alignment?.y ?? rawY);
      controller.moveClip(active.anchorId, active.lastStart, active.lastY);
    };

    const endDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
      const active = drag.current;
      if (!active || active.pointerId !== event.pointerId) return;
      controller.moveClip(active.anchorId, active.lastStart, active.lastY);
      onAlignmentSuggestions([]);
      drag.current = null;
      setDragging(false);
    };

    const beginResize = (edge: "start" | "end", event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !durationResizable) return;
      event.preventDefault();
      event.stopPropagation();
      if (!selected) controller.selectClip(clip.id);
      const originX = event.clientX;
      const originalStart = clip.start;
      const originalDuration = clip.duration;
      const originalEnd = originalStart + originalDuration;
      const originalKeyframes = clip.keyframes;
      const minimumDuration = 1 / fps;
      setResizing(true);
      const move = (pointer: PointerEvent) => {
        const delta = (pointer.clientX - originX) / pxPerSecond;
        if (edge === "start") {
          const rawStart = originalStart + delta;
          const candidateStart = Math.max(0, Math.min(originalEnd - minimumDuration, rawStart));
          const snapshot = controller.getSnapshot();
          const alignment = findTimelineAlignment(
            {
              start: candidateStart,
              duration: originalEnd - candidateStart,
              y: clip.y,
              height: timelineClipHeight(clip),
            },
            snapshot.clips,
            new Set([clip.id]),
            pxPerSecond,
            verticalZoom,
            ["start"],
            [],
            snapshot.currentTime,
          );
          onAlignmentSuggestions(alignment?.suggestions ?? []);
          const snappedStart =
            !snapEnabled || pointer.shiftKey ? rawStart : (alignment?.start ?? Math.round(rawStart * fps) / fps);
          const start = Math.max(0, Math.min(originalEnd - minimumDuration, snappedStart));
          controller.resizeStaticClip(clip.id, start, originalEnd - start, {
            duration: originalDuration,
            keyframes: originalKeyframes,
          });
        } else {
          const rawDuration = originalDuration + delta;
          const candidateDuration = Math.max(minimumDuration, rawDuration);
          const snapshot = controller.getSnapshot();
          const alignment = findTimelineAlignment(
            { start: originalStart, duration: candidateDuration, y: clip.y, height: timelineClipHeight(clip) },
            snapshot.clips,
            new Set([clip.id]),
            pxPerSecond,
            verticalZoom,
            ["end"],
            [],
            snapshot.currentTime,
          );
          onAlignmentSuggestions(alignment?.suggestions ?? []);
          const duration = Math.max(
            minimumDuration,
            !snapEnabled || pointer.shiftKey
              ? rawDuration
              : alignment?.time !== undefined
                ? alignment.time - originalStart
                : Math.round(rawDuration * fps) / fps,
          );
          controller.resizeStaticClip(clip.id, originalStart, duration, {
            duration: originalDuration,
            keyframes: originalKeyframes,
          });
        }
      };
      const end = () => {
        setResizing(false);
        onAlignmentSuggestions([]);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end, { once: true });
      window.addEventListener("pointercancel", end, { once: true });
    };

    const beginGroupResize = (edge: GroupResizeEdge, event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || clip.kind !== "group") return;
      event.preventDefault();
      event.stopPropagation();
      if (!selected) controller.selectClip(clip.id);
      const originX = event.clientX;
      const originY = event.clientY;
      const originalStart = clip.start;
      const originalEnd = clip.start + clip.duration;
      const originalTop = clip.y;
      const originalBottom = clip.y + timelineGroupHeight(clip);
      const minimumDuration = 1 / fps;
      setResizing(true);
      const move = (pointer: PointerEvent) => {
        const rawDeltaTime = (pointer.clientX - originX) / pxPerSecond;
        const deltaTime = !snapEnabled || pointer.shiftKey ? rawDeltaTime : Math.round(rawDeltaTime * fps) / fps;
        const deltaY = (pointer.clientY - originY) / verticalZoom;
        let left = originalStart;
        let right = originalEnd;
        let top = originalTop;
        let bottom = originalBottom;
        if (edge.includes("w")) left = Math.max(0, Math.min(originalEnd - minimumDuration, originalStart + deltaTime));
        if (edge.includes("e")) right = Math.max(originalStart + minimumDuration, originalEnd + deltaTime);
        if (edge.includes("n")) top = Math.max(0, Math.min(originalBottom - MIN_GROUP_HEIGHT, originalTop + deltaY));
        if (edge.includes("s")) bottom = Math.max(originalTop + MIN_GROUP_HEIGHT, originalBottom + deltaY);
        const horizontalEdges: TimelineEdge[] = edge.includes("w") ? ["start"] : edge.includes("e") ? ["end"] : [];
        const verticalEdges: TimelineVerticalEdge[] = edge.includes("n")
          ? ["top"]
          : edge.includes("s")
            ? ["bottom"]
            : [];
        const snapshot = controller.getSnapshot();
        const alignment = findTimelineAlignment(
          { start: left, duration: right - left, y: top, height: bottom - top },
          snapshot.clips,
          timelineGroupDescendants(snapshot.clips, [clip.id]),
          pxPerSecond,
          verticalZoom,
          horizontalEdges,
          verticalEdges,
          horizontalEdges.length ? snapshot.currentTime : undefined,
        );
        onAlignmentSuggestions(alignment?.suggestions ?? []);
        if (alignment && snapEnabled && !pointer.shiftKey) {
          if (edge.includes("w") && alignment.start !== undefined)
            left = Math.min(right - minimumDuration, alignment.start);
          else if (edge.includes("e") && alignment.time !== undefined)
            right = Math.max(left + minimumDuration, alignment.time);
          if (alignment.y !== undefined) {
            const alignedHeight = bottom - top;
            if (edge.includes("n")) top = Math.min(bottom - MIN_GROUP_HEIGHT, alignment.y);
            else if (edge.includes("s")) bottom = Math.max(top + MIN_GROUP_HEIGHT, alignment.y + alignedHeight);
          }
        }
        controller.resizeTimelineGroup(clip.id, left, top, right - left, bottom - top);
      };
      const end = () => {
        setResizing(false);
        onAlignmentSuggestions([]);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end, { once: true });
      window.addEventListener("pointercancel", end, { once: true });
    };

    const beginKeyframeDrag = (keyframeId: string, originalTime: number, event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const originX = event.clientX;
      const move = (pointer: PointerEvent) => {
        const rawTime = Math.max(0, Math.min(clip.duration, originalTime + (pointer.clientX - originX) / pxPerSecond));
        const time = !snapEnabled || pointer.shiftKey ? rawTime : Math.round(rawTime * fps) / fps;
        controller.updateKeyframe(clip.id, keyframeId, { time });
        controller.setTime(clip.start + time);
      };
      const end = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end, { once: true });
      window.addEventListener("pointercancel", end, { once: true });
    };

    return (
      <button
        className={`timeline-clip free-clip clip-${clip.kind} ${selected ? "selected" : ""} ${dragging ? "dragging" : ""} ${resizing ? "resizing" : ""} ${clip.groupId ? "nested" : ""} ${clip.locked ? "locked" : ""} ${clip.solo ? "solo" : ""} ${visual && clip.visible === false ? "visual-hidden" : ""} ${visual || muted || clip.locked || clip.solo ? "has-status" : ""}`}
        data-clip-id={clip.id}
        data-group-id={clip.groupId ?? ""}
        data-start={clip.start}
        data-y={clip.y}
        data-duration={clip.duration}
        data-height={timelineClipHeight(clip)}
        data-nesting-depth={nestingDepth}
        title={t("ドラッグで移動 / Shift+ドラッグで水平・垂直移動 / Ctrl+ドラッグで複製")}
        onPointerDown={beginDrag}
        onPointerMove={dragClip}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={(event) => {
          const target = event.target as Element;
          if (clip.locked || target.closest(".timeline-keyframe, .clip-trim-handle, .group-resize-handle")) return;
          event.preventDefault();
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          const requestedTime = Math.min(clip.duration, Math.max(0, (event.clientX - rect.left) / pxPerSecond));
          const time = controller.addEmptyKeyframe(clip.id, requestedTime);
          if (time === undefined) return;
          controller.setTime(clip.start + time);
          if (!selected) controller.selectClip(clip.id);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!selected) controller.selectClip(clip.id);
          const rect = event.currentTarget.getBoundingClientRect();
          const time = clip.start + Math.min(clip.duration, Math.max(0, (event.clientX - rect.left) / pxPerSecond));
          controller.openContextMenu({
            x: event.clientX,
            y: event.clientY,
            scope: "clip",
            time,
            timelineY: clip.y,
            positionX: clip.positionX ?? 0,
            positionY: clip.positionY ?? 0,
          });
        }}
        style={
          {
            left: clip.start * pxPerSecond,
            top: clip.y * verticalZoom,
            width: clipWidth,
            height: clipHeight,
            zIndex: dragging
              ? 30_000
              : clip.kind === "group"
                ? 100 + nestingDepth * 100 + (selected ? 1 : 0)
                : Math.max(1_000, 10_000 + nestingDepth * 100 - Math.round(clip.y)),
            "--clip-color": clip.color,
          } as React.CSSProperties
        }
      >
        {(dragging || resizing) && (
          <output className="clip-drag-readout">
            {resizing ? `${clip.duration.toFixed(2)}s` : `${clip.start.toFixed(2)}s · y ${Math.round(clip.y)}`}
          </output>
        )}
        <span className="timeline-clip-kind">
          {clip.kind === "group" ? (
            <FolderList16Regular />
          ) : clip.kind === "filter" ? (
            <Filter16Regular />
          ) : clip.kind === "title" ? (
            <TextT12Regular />
          ) : clip.kind === "audio" ? (
            <MusicNote216Regular />
          ) : clip.kind === "object" ? (
            <Cube16Regular />
          ) : (
            <VideoClip16Regular />
          )}
        </span>
        <strong>
          {clip.name}
          {clip.kind === "group" ? ` · ${childCount}` : ""}
        </strong>
        {(muted || visual || clip.locked || clip.solo) && (
          <span
            className="timeline-clip-status"
            role="img"
            aria-label={[
              muted ? t("ミュート") : "",
              clip.solo ? t("ソロ") : "",
              clip.locked ? t("ロック") : "",
              visual ? t(clip.visible === false ? "非表示" : "表示") : "",
            ]
              .filter(Boolean)
              .join(", ")}
          >
            {muted && (
              <span title={t("ミュート")}>
                <SpeakerMute />
              </span>
            )}
            {clip.solo && <span title={t("ソロ")}>S</span>}
            {clip.locked && <span title={t("ロック")}>L</span>}
            {visual && (
              <span title={t(clip.visible === false ? "非表示" : "表示")}>
                {clip.visible === false ? <EyeOff /> : <Eye />}
              </span>
            )}
          </span>
        )}
        {(clip.keyframes ?? []).map((keyframe) => (
          <i
            className="timeline-keyframe"
            key={keyframe.id}
            title={`${keyframe.property || t("未設定")}${keyframe.property ? `: ${keyframe.value}` : ""} · ${t("ドラッグで時刻変更")}`}
            style={{ left: `${Math.max(0, Math.min(100, (keyframe.time / Math.max(0.001, clip.duration)) * 100))}%` }}
            onPointerDown={(event) => beginKeyframeDrag(keyframe.id, keyframe.time, event)}
            onClick={(event) => {
              event.stopPropagation();
              controller.setTime(clip.start + keyframe.time);
              controller.selectClip(clip.id);
            }}
          />
        ))}
        {clip.kind === "audio" && (
          <div className="waveform" data-waveform-source={waveformPeaks?.length ? "media" : "pending"}>
            {displayedWaveformPeaks.map((peak, i) => (
              <i key={i} style={{ height: `${Math.max(4, Math.min(100, peak * 100))}%` }} />
            ))}
          </div>
        )}
        {verticallyVisible && clip.kind === "video" && asset && (asset.kind === "video" || asset.kind === "image") && (
          <TimelineMediaStrip
            asset={asset}
            clip={clip}
            width={clipWidth}
            height={clipHeight}
            pxPerSecond={pxPerSecond}
            fps={fps}
            viewport={timelineViewport}
            controller={controller}
          />
        )}
        {selected && !clip.locked && durationResizable && clip.kind !== "group" && (
          <>
            <i
              className="clip-trim-handle trim-start"
              title={t("左端をドラッグして長さを変更")}
              onPointerDown={(event) => beginResize("start", event)}
            />
            <i
              className="clip-trim-handle trim-end"
              title={t("右端をドラッグして長さを変更")}
              onPointerDown={(event) => beginResize("end", event)}
            />
          </>
        )}
        {selected && clip.kind === "group" && (
          <span className="timeline-group-bounds" style={{ height: timelineGroupHeight(clip) * verticalZoom }}>
            {!clip.locked &&
              (["n", "s", "e", "w", "ne", "nw", "se", "sw"] as GroupResizeEdge[]).map((edge) => (
                <i
                  key={edge}
                  className={`group-resize-handle group-resize-${edge}`}
                  data-resize-edge={edge}
                  title={t("グループ境界を伸縮")}
                  onPointerDown={(event) => beginGroupResize(edge, event)}
                />
              ))}
          </span>
        )}
      </button>
    );
  },
  (previous, next) =>
    previous.clip === next.clip &&
    previous.asset === next.asset &&
    previous.waveformPeaks === next.waveformPeaks &&
    previous.pxPerSecond === next.pxPerSecond &&
    previous.verticalZoom === next.verticalZoom &&
    previous.timelineViewport.scrollLeft === next.timelineViewport.scrollLeft &&
    previous.timelineViewport.scrollTop === next.timelineViewport.scrollTop &&
    previous.timelineViewport.width === next.timelineViewport.width &&
    previous.timelineViewport.height === next.timelineViewport.height &&
    previous.selected === next.selected &&
    previous.durationResizable === next.durationResizable &&
    previous.childCount === next.childCount &&
    previous.nestingDepth === next.nestingDepth &&
    previous.fps === next.fps &&
    previous.snapEnabled === next.snapEnabled &&
    previous.onAlignmentSuggestions === next.onAlignmentSuggestions,
);
