import {
  MIN_WORKSPACE_HEIGHT,
  BASE_PX_PER_SECOND,
  MIN_CLIP_WIDTH,
  TIME_RULER_HEIGHT,
  AlignmentSuggestion,
  zoomAnchorScrollLeft,
  timelineNestingDepths,
} from "./timeline/layout";
import { TimelineRuler, groupCameraKeyframes, formatClock, formatPreciseClock } from "./timeline/ruler";
import { requestPreviewAction, Clip } from "./timeline/clip";

import { timelineThumbnailCache, pendingTimelineThumbnails } from "./timeline/thumbnail-cache";

import { TimelineTransport } from "./timeline-transport";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AUDIO_WAVEFORM_VERSION,
  clampTimelineVerticalZoom,
  clampTimelineZoom,
  shallowEqual,
  timelineClipHeight,
  timelineGroupHeight,
  useEditor,
} from "../core/interface";

import { useI18n } from "../core/i18n";

import { PANEL_RESIZE_END_EVENT } from "../core/interface/panel-resize-session";

export function TimelinePanel() {
  const { state, controller } = useEditor(
    (value) => ({
      assets: value.assets,
      background: value.background,
      clips: value.clips,
      duration: value.duration,
      fps: value.fps,
      loopPlayback: value.loopPlayback,
      markers: value.markers,
      playing: value.playing,
      selectedCameraKeyframeIds: value.selectedCameraKeyframeIds,
      selectedClipIds: value.selectedClipIds,
      snapEnabled: value.snapEnabled,
      timelineVerticalZoom: value.timelineVerticalZoom,
      zoom: value.zoom,
    }),
    shallowEqual,
  );
  const { t } = useI18n();
  useEffect(() => {
    const reset = () => {
      for (const pending of pendingTimelineThumbnails.values()) pending.controller.abort();
      pendingTimelineThumbnails.clear();
      timelineThumbnailCache.clear();
    };
    window.addEventListener("gfxutl:project-reset", reset);
    return () => {
      window.removeEventListener("gfxutl:project-reset", reset);
      reset();
    };
  }, []);
  const pxPerSecond = BASE_PX_PER_SECOND * state.zoom;
  const panelRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingZoomAnchorRef = useRef<{ zoom: number; time: number; pointerX: number } | null>(null);
  const pendingVerticalZoomAnchorRef = useRef<{ zoom: number; y: number; pointerY: number } | null>(null);
  const [dropPoint, setDropPoint] = useState<{ x: number; y: number } | null>(null);
  const [selectionBox, setSelectionBox] = useState<{ left: number; top: number; width: number; height: number } | null>(
    null,
  );
  const [cursorGuideX, setCursorGuideX] = useState<number | null>(null);
  const [alignmentSuggestions, setAlignmentSuggestions] = useState<AlignmentSuggestion[]>([]);
  const [timelineViewport, setTimelineViewport] = useState({ scrollLeft: 0, scrollTop: 0, width: 0, height: 0 });
  useEffect(() => {
    const audioAssetIds = new Set(
      state.clips.filter((clip) => clip.kind === "audio" && clip.assetId).map((clip) => clip.assetId as string),
    );
    for (const asset of state.assets) {
      if (!audioAssetIds.has(asset.id) || asset.kind !== "audio" || (asset.fileStatus && asset.fileStatus !== "ready"))
        continue;
      if (asset.waveformVersion === AUDIO_WAVEFORM_VERSION && asset.waveformPeaks?.length) continue;
      void controller.getMediaThumbnail(asset.id).catch(() => undefined);
    }
  }, [controller, state.assets, state.clips]);
  const logicalWorkspaceHeight = useMemo(
    () =>
      Math.max(
        ...state.clips.map(
          (clip) => clip.y + (clip.kind === "group" ? timelineGroupHeight(clip) : timelineClipHeight(clip)) + 48,
        ),
        MIN_WORKSPACE_HEIGHT,
      ),
    [state.clips],
  );
  const workspaceHeight = Math.max(MIN_WORKSPACE_HEIGHT, logicalWorkspaceHeight * state.timelineVerticalZoom);
  const nestingDepths = useMemo(() => timelineNestingDepths(state.clips), [state.clips]);
  const orderedClips = useMemo(
    () =>
      [...state.clips].sort((a, b) => {
        if (a.kind !== b.kind && (a.kind === "group" || b.kind === "group")) return a.kind === "group" ? -1 : 1;
        return (nestingDepths.get(a.id) ?? 0) - (nestingDepths.get(b.id) ?? 0);
      }),
    [nestingDepths, state.clips],
  );
  const childCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const clip of state.clips) if (clip.groupId) counts.set(clip.groupId, (counts.get(clip.groupId) ?? 0) + 1);
    return counts;
  }, [state.clips]);
  const visibleOrderedClips = useMemo(() => {
    if (timelineViewport.width <= 0 || timelineViewport.height <= 0) return orderedClips;
    const overscanX = 240;
    const overscanY = 96;
    const leftTime = Math.max(0, (timelineViewport.scrollLeft - overscanX) / Math.max(0.001, pxPerSecond));
    const rightTime = (timelineViewport.scrollLeft + timelineViewport.width + overscanX) / Math.max(0.001, pxPerSecond);
    const top = Math.max(0, timelineViewport.scrollTop - TIME_RULER_HEIGHT - overscanY);
    const bottom = timelineViewport.scrollTop + timelineViewport.height + overscanY;
    return orderedClips.filter((clip) => {
      if (state.selectedClipIds.includes(clip.id)) return true;
      const clipTop = clip.y * state.timelineVerticalZoom;
      const clipBottom = clipTop + timelineClipHeight(clip) * state.timelineVerticalZoom;
      return clip.start < rightTime && clip.start + clip.duration > leftTime && clipTop < bottom && clipBottom > top;
    });
  }, [orderedClips, pxPerSecond, state.selectedClipIds, state.timelineVerticalZoom, timelineViewport]);
  const cameraKeyframeGroups = useMemo(
    () => groupCameraKeyframes(state.background.scene.keyframes ?? [], state.fps),
    [state.background.scene.keyframes, state.fps],
  );
  const assetsById = useMemo(() => new Map(state.assets.map((asset) => [asset.id, asset])), [state.assets]);
  const minimumSequenceDuration = useMemo(
    () =>
      state.clips.reduce(
        (end, clip) => Math.max(end, Number.isFinite(clip.start + clip.duration) ? clip.start + clip.duration : 0),
        1 / state.fps,
      ),
    [state.clips, state.fps],
  );
  const workspaceWidth = state.duration * pxPerSecond + 160;

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const anchor = pendingZoomAnchorRef.current;
    if (!scroll || !anchor || anchor.zoom !== state.zoom) return;
    scroll.scrollLeft = zoomAnchorScrollLeft(
      anchor.time,
      anchor.pointerX,
      state.zoom,
      state.duration,
      scroll.clientWidth,
    );
    pendingZoomAnchorRef.current = null;
  }, [state.duration, state.zoom]);

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const anchor = pendingVerticalZoomAnchorRef.current;
    if (!scroll || !anchor || anchor.zoom !== state.timelineVerticalZoom) return;
    const desired = anchor.y * state.timelineVerticalZoom + TIME_RULER_HEIGHT - anchor.pointerY;
    scroll.scrollTop = Math.max(0, Math.min(scroll.scrollHeight - scroll.clientHeight, desired));
    pendingVerticalZoomAnchorRef.current = null;
  }, [state.timelineVerticalZoom, workspaceHeight]);

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      setTimelineViewport((current) => {
        const next = {
          scrollLeft: scroll.scrollLeft,
          scrollTop: scroll.scrollTop,
          width: scroll.clientWidth,
          height: scroll.clientHeight,
        };
        return current.scrollLeft === next.scrollLeft &&
          current.scrollTop === next.scrollTop &&
          current.width === next.width &&
          current.height === next.height
          ? current
          : next;
      });
    };
    const schedule = () => {
      if (frame || document.body.classList.contains("is-resizing")) return;
      frame = requestAnimationFrame(update);
    };
    update();
    scroll.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener(PANEL_RESIZE_END_EVENT, schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(scroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroll.removeEventListener("scroll", schedule);
      window.removeEventListener(PANEL_RESIZE_END_EVENT, schedule);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const panel = panelRef.current;
    const scroll = scrollRef.current;
    if (!panel || !scroll) return;
    const zoomAtPointer = (event: WheelEvent) => {
      if (event.shiftKey) {
        event.preventDefault();
        const rect = scroll.getBoundingClientRect();
        const pointerY = Math.max(0, Math.min(scroll.clientHeight, event.clientY - rect.top));
        const snapshot = controller.getSnapshot();
        const currentZoom = snapshot.timelineVerticalZoom;
        const pendingAnchor = pendingVerticalZoomAnchorRef.current;
        const currentScrollTop =
          pendingAnchor?.zoom === currentZoom
            ? Math.max(0, pendingAnchor.y * currentZoom + TIME_RULER_HEIGHT - pendingAnchor.pointerY)
            : scroll.scrollTop;
        const yAtPointer = Math.max(0, (currentScrollTop + pointerY - TIME_RULER_HEIGHT) / currentZoom);
        const wheelDelta = event.deltaY || event.deltaX;
        const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? wheelDelta * 16 : wheelDelta;
        const nextZoom = clampTimelineVerticalZoom(currentZoom * Math.exp(-delta * 0.0025));
        if (nextZoom === currentZoom) return;
        pendingVerticalZoomAnchorRef.current = { zoom: nextZoom, y: yAtPointer, pointerY };
        controller.setTimelineVerticalZoom(nextZoom);
        return;
      }
      // Browsers expose a trackpad pinch as a ctrlKey WheelEvent. A physical
      // mouse reaches the same path only while the user is holding Ctrl.
      if (!event.ctrlKey) return;
      event.preventDefault();
      const rect = scroll.getBoundingClientRect();
      const pointerX = Math.max(0, Math.min(scroll.clientWidth, event.clientX - rect.left));
      const snapshot = controller.getSnapshot();
      const currentZoom = snapshot.zoom;
      const pendingAnchor = pendingZoomAnchorRef.current;
      const currentScrollLeft =
        pendingAnchor?.zoom === currentZoom
          ? zoomAnchorScrollLeft(
              pendingAnchor.time,
              pendingAnchor.pointerX,
              currentZoom,
              snapshot.duration,
              scroll.clientWidth,
            )
          : scroll.scrollLeft;
      const timeAtPointer = (currentScrollLeft + pointerX) / (BASE_PX_PER_SECOND * currentZoom);
      const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      const nextZoom = clampTimelineZoom(currentZoom * Math.exp(-delta * 0.0025));
      if (nextZoom === currentZoom) return;
      pendingZoomAnchorRef.current = { zoom: nextZoom, time: timeAtPointer, pointerX };
      controller.setZoom(nextZoom);
    };
    // Capture on the whole panel so pinch gestures that begin over an overlay
    // (including the transport pill) still control the timeline zoom.
    panel.addEventListener("wheel", zoomAtPointer, { passive: false, capture: true });
    return () => panel.removeEventListener("wheel", zoomAtPointer, { capture: true });
  }, [controller]);

  const positionFromPointer = (clientX: number, clientY: number) => {
    const scroll = scrollRef.current;
    if (!scroll) return { time: 0, y: 0 };
    const rect = scroll.getBoundingClientRect();
    return {
      time: Math.max(0, (clientX - rect.left + scroll.scrollLeft) / pxPerSecond),
      y: Math.max(0, (clientY - rect.top + scroll.scrollTop - TIME_RULER_HEIGHT) / state.timelineVerticalZoom),
    };
  };

  const beginSelection = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest(".timeline-clip")) return;
    // Let fingers scroll the workspace; the ruler and clips retain direct editing.
    if (event.pointerType === "touch") return;
    event.preventDefault();
    const origin = positionFromPointer(event.clientX, event.clientY);
    const originX = origin.time * pxPerSecond;
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    const baseSelection = additive ? [...state.selectedClipIds] : [];
    let dragged = false;
    const move = (pointer: PointerEvent) => {
      const point = positionFromPointer(pointer.clientX, pointer.clientY);
      const x = point.time * pxPerSecond;
      if (!dragged && Math.hypot(pointer.clientX - event.clientX, pointer.clientY - event.clientY) < 4) return;
      dragged = true;
      const box = {
        left: Math.min(originX, x),
        top: Math.min(origin.y, point.y),
        width: Math.abs(x - originX),
        height: Math.abs(point.y - origin.y),
      };
      setSelectionBox({
        ...box,
        top: box.top * state.timelineVerticalZoom,
        height: box.height * state.timelineVerticalZoom,
      });
      const ids = state.clips
        .filter((clip) => {
          const left = clip.start * pxPerSecond;
          const right = left + Math.max(MIN_CLIP_WIDTH, clip.duration * pxPerSecond);
          const bottom = clip.y + timelineClipHeight(clip);
          return (
            left <= box.left + box.width && right >= box.left && clip.y <= box.top + box.height && bottom >= box.top
          );
        })
        .map((clip) => clip.id);
      controller.selectClips([...new Set([...baseSelection, ...ids])]);
    };
    const end = () => {
      if (!dragged) {
        controller.setTime(origin.time);
        if (!additive) controller.selectClips([]);
      }
      setSelectionBox(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
    window.addEventListener("pointercancel", end, { once: true });
  };

  const dragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    const point = positionFromPointer(event.clientX, event.clientY);
    setDropPoint({ x: point.time * pxPerSecond, y: point.y });
  };

  const dropAsset = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const assetId = event.dataTransfer.getData("application/x-gfxutl-asset");
    const explorerPath = event.dataTransfer.getData("application/x-gfxutl-path");
    const legacyAssetId = !assetId && !explorerPath ? event.dataTransfer.getData("text/plain") : "";
    const point = positionFromPointer(event.clientX, event.clientY);
    setDropPoint(null);
    if (assetId) controller.addAssetToTimeline(assetId, point.time, point.y);
    else if (explorerPath) void controller.addExplorerFileToTimeline(explorerPath, point.time, point.y);
    else if (legacyAssetId) controller.addAssetToTimeline(legacyAssetId, point.time, point.y);
  };

  const beginRulerScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const pointerId = event.pointerId;
    const update = (clientX: number) =>
      controller.setTime(Math.min(state.duration, positionFromPointer(clientX, event.clientY).time));
    update(event.clientX);
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId === pointerId) update(pointer.clientX);
    };
    const end = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  const addCameraKeyframeFromRuler = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    controller.addCameraKeyframe(Math.min(state.duration, positionFromPointer(event.clientX, event.clientY).time));
  };

  return (
    <section className="timeline-panel panel" ref={panelRef}>
      <TimelineTransport
        duration={state.duration}
        durationLabel={formatClock(state.duration)}
        playing={state.playing}
        loopPlayback={state.loopPlayback}
        onSeek={controller.setTime}
        onNudge={controller.nudge}
        onTogglePlayback={controller.togglePlayback}
        onToggleLoop={controller.toggleLoopPlayback}
        onPreviewAction={requestPreviewAction}
      >
        <TimelineClock />
      </TimelineTransport>
      <div className="timeline-scroll free-timeline-scroll" ref={scrollRef}>
        <div
          className={`timeline-workspace ${dropPoint ? "drop-active" : ""}`}
          style={
            {
              width: workspaceWidth,
              height: workspaceHeight + TIME_RULER_HEIGHT,
              "--timeline-grid-y": `${26 * state.timelineVerticalZoom}px`,
              "--timeline-ruler-h": `${TIME_RULER_HEIGHT}px`,
            } as React.CSSProperties
          }
          onPointerDown={beginSelection}
          onMouseMove={(event) => setCursorGuideX(positionFromPointer(event.clientX, event.clientY).time * pxPerSecond)}
          onMouseLeave={() => setCursorGuideX(null)}
          onDragOver={dragOver}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropPoint(null);
          }}
          onDrop={dropAsset}
          onContextMenu={(event) => {
            event.preventDefault();
            const point = positionFromPointer(event.clientX, event.clientY);
            controller.openContextMenu({
              x: event.clientX,
              y: event.clientY,
              scope: "timeline",
              time: point.time,
              timelineY: point.y,
              positionX: 0,
              positionY: 0,
            });
          }}
        >
          <TimelineRuler
            duration={state.duration}
            minimumDuration={minimumSequenceDuration}
            fps={state.fps}
            snapEnabled={state.snapEnabled}
            pxPerSecond={pxPerSecond}
            scrollLeft={timelineViewport.scrollLeft}
            viewportWidth={timelineViewport.width}
            cameraKeyframes={cameraKeyframeGroups}
            selectedCameraKeyframeIds={state.selectedCameraKeyframeIds}
            controller={controller}
            onPointerDown={beginRulerScrub}
            onDoubleClick={addCameraKeyframeFromRuler}
          />
          {cursorGuideX !== null && <div className="timeline-cursor-guide" style={{ left: cursorGuideX }} />}
          {state.markers.map((marker) => (
            <button
              key={marker.id}
              className="timeline-marker"
              title={`${marker.label} · ${t("クリックで移動 / ダブルクリックで改名 / Shift+クリックで削除")}`}
              style={{ left: marker.time * pxPerSecond, "--marker-color": marker.color } as React.CSSProperties}
              onPointerDown={(event) => event.stopPropagation()}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const point = positionFromPointer(event.clientX, event.clientY);
                controller.openContextMenu({
                  x: event.clientX,
                  y: event.clientY,
                  scope: "timeline",
                  time: marker.time,
                  timelineY: point.y,
                  positionX: 0,
                  positionY: 0,
                  markerId: marker.id,
                });
              }}
              onDoubleClick={(event) => {
                event.stopPropagation();
                controller.openMarkerRenameDialog(marker.id);
              }}
              onClick={(event) => {
                event.stopPropagation();
                if (event.shiftKey) controller.removeMarker(marker.id);
                else controller.setTime(marker.time);
              }}
            >
              <i />
              <span>{marker.label}</span>
            </button>
          ))}
          <div className="timeline-track-surface" style={{ height: workspaceHeight }}>
            <div
              className="timeline-sequence-end-guide"
              style={{ left: state.duration * pxPerSecond }}
              aria-hidden="true"
            />
            {dropPoint && (
              <div
                className="asset-drop-ghost"
                style={{ left: dropPoint.x, top: dropPoint.y * state.timelineVerticalZoom }}
              >
                <span>{t("ここに配置")}</span>
              </div>
            )}
            {alignmentSuggestions.map((suggestion) => (
              <div
                key={suggestion.axis}
                className={`timeline-alignment-guide axis-${suggestion.axis}`}
                data-axis={suggestion.axis}
                data-target-clip-id={suggestion.targetId}
                data-moving-edge={suggestion.movingEdge}
                data-target-edge={suggestion.targetEdge}
                style={
                  suggestion.axis === "x"
                    ? {
                        left: suggestion.x,
                        top: suggestion.top * state.timelineVerticalZoom,
                        height: suggestion.height * state.timelineVerticalZoom,
                      }
                    : { left: suggestion.left, top: suggestion.y * state.timelineVerticalZoom, width: suggestion.width }
                }
              >
                <span>
                  {t(
                    suggestion.axis === "x"
                      ? suggestion.targetEdge === "playhead"
                        ? "再生位置に揃える"
                        : "端を揃える"
                      : "高さを揃える",
                  )}
                </span>
              </div>
            ))}
            {selectionBox && <div className="timeline-selection-box" style={selectionBox} />}
            {visibleOrderedClips.map((clip) => {
              const asset = clip.assetId ? assetsById.get(clip.assetId) : undefined;
              return (
                <Clip
                  key={clip.id}
                  clip={clip}
                  asset={asset}
                  waveformPeaks={asset?.waveformVersion === AUDIO_WAVEFORM_VERSION ? asset.waveformPeaks : undefined}
                  pxPerSecond={pxPerSecond}
                  verticalZoom={state.timelineVerticalZoom}
                  timelineViewport={timelineViewport}
                  selected={state.selectedClipIds.includes(clip.id)}
                  durationResizable
                  childCount={childCounts.get(clip.id) ?? 0}
                  nestingDepth={nestingDepths.get(clip.id) ?? 0}
                  fps={state.fps}
                  snapEnabled={state.snapEnabled}
                  onAlignmentSuggestions={setAlignmentSuggestions}
                  controller={controller}
                />
              );
            })}
          </div>
          <TimelinePlayhead pxPerSecond={pxPerSecond} />
        </div>
      </div>
    </section>
  );
}

function TimelineClock() {
  const { state: currentTime } = useEditor((state) => state.currentTime);
  return (
    <>
      <time className="timeline-pill-clock timeline-pill-clock-compact" dateTime={`PT${Math.max(0, currentTime)}S`}>
        {formatClock(currentTime)}
      </time>
      <time className="timeline-pill-clock timeline-pill-clock-precise" dateTime={`PT${Math.max(0, currentTime)}S`}>
        {formatPreciseClock(currentTime)}
      </time>
    </>
  );
}

function TimelinePlayhead({ pxPerSecond }: { pxPerSecond: number }) {
  const { state: currentTime } = useEditor((state) => state.currentTime);
  return (
    <div className="playhead free-playhead" style={{ left: currentTime * pxPerSecond }}>
      <div className="playhead-cap" />
      <i />
    </div>
  );
}
