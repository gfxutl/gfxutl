import { ByteLru } from "../core/byte-lru";
import { TimelineTransport } from "./timeline-transport";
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
import {
  memo,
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
  clipWaveformPeaks,
  findTimelinePlayheadAlignment,
  MIN_GROUP_HEIGHT,
  shallowEqual,
  timelineClipHeight,
  timelineGroupHeight,
  timelineGroupDescendants,
  useEditor,
} from "../core/interface";
import type { MediaAsset, SceneKeyframe, TimelineClip } from "../core/interface";
import { useI18n } from "../core/i18n";
import { constrainTimelineDrag, resolveTimelineDragAxis, type TimelineDragAxis } from "../core/interface/timeline-drag";
import { timelineRulerSeekTime } from "../core/interface/timeline-ruler-seek";
import { PANEL_RESIZE_END_EVENT } from "../core/interface/panel-resize-session";

const MIN_WORKSPACE_HEIGHT = 720;
const BASE_PX_PER_SECOND = 26;
const MIN_CLIP_WIDTH = 34;
const TIME_RULER_HEIGHT = 24;
const TIMELINE_THUMBNAIL_WIDTH = 72;
const TIMELINE_THUMBNAIL_RASTER_WIDTH = 144;
const TIMELINE_THUMBNAIL_CACHE_LIMIT = 160;
const TIMELINE_THUMBNAIL_CONCURRENCY = 2;
const timelineThumbnailCache = new ByteLru<string, HTMLCanvasElement>(16 * 1024 * 1024, TIMELINE_THUMBNAIL_CACHE_LIMIT);
interface PendingTimelineThumbnail {
  promise: Promise<HTMLCanvasElement>;
  controller: AbortController;
  subscribers: number;
  settled: boolean;
  key: string;
}
interface TimelineThumbnailJob {
  run: () => Promise<void>;
  reject: (reason: unknown) => void;
  signal?: AbortSignal;
  started: boolean;
  onAbort?: () => void;
}
const pendingTimelineThumbnails = new Map<string, PendingTimelineThumbnail>();
const timelineThumbnailQueue: TimelineThumbnailJob[] = [];
let activeTimelineThumbnailRequests = 0;
type GroupResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
type TimelineEdge = "start" | "end";
type TimelineHorizontalTargetEdge = TimelineEdge | "playhead";
type TimelineVerticalEdge = "top" | "center" | "bottom";
interface HorizontalAlignmentSuggestion {
  axis: "x";
  x: number;
  top: number;
  height: number;
  targetId: string;
  movingEdge: TimelineEdge;
  targetEdge: TimelineHorizontalTargetEdge;
}
interface VerticalAlignmentSuggestion {
  axis: "y";
  y: number;
  left: number;
  width: number;
  targetId: string;
  movingEdge: TimelineVerticalEdge;
  targetEdge: TimelineVerticalEdge;
}
type AlignmentSuggestion = HorizontalAlignmentSuggestion | VerticalAlignmentSuggestion;

interface CameraKeyframeGroup {
  time: number;
  keyframes: SceneKeyframe[];
}

function isVisualClip(clip: TimelineClip) {
  return clip.kind === "video" || clip.kind === "title" || clip.kind === "object" || clip.kind === "filter";
}

function zoomAnchorScrollLeft(time: number, pointerX: number, zoom: number, duration: number, viewportWidth: number) {
  const desired = time * BASE_PX_PER_SECOND * zoom - pointerX;
  const maximum = Math.max(0, duration * BASE_PX_PER_SECOND * zoom + 160 - viewportWidth);
  return Math.max(0, Math.min(maximum, desired));
}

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

function TimelineRuler({
  duration,
  minimumDuration,
  fps,
  snapEnabled,
  pxPerSecond,
  scrollLeft,
  viewportWidth,
  cameraKeyframes,
  selectedCameraKeyframeIds,
  controller,
  onPointerDown,
  onDoubleClick,
}: {
  duration: number;
  minimumDuration: number;
  fps: number;
  snapEnabled: boolean;
  pxPerSecond: number;
  scrollLeft: number;
  viewportWidth: number;
  cameraKeyframes: CameraKeyframeGroup[];
  selectedCameraKeyframeIds: string[];
  controller: typeof import("../core/interface").editorController;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onDoubleClick: (event: ReactMouseEvent<HTMLDivElement>) => void;
}) {
  const { t } = useI18n();
  const [hoverSeek, setHoverSeek] = useState<{ time: number; alignRight: boolean } | null>(null);
  const majorStep = niceTimelineStep(76 / Math.max(0.001, pxPerSecond));
  const minorStep = majorStep / 5;
  const ticks = useMemo(() => {
    const buffer = 24;
    const startTime = Math.max(0, (scrollLeft - buffer) / pxPerSecond);
    const endTime = Math.min(duration, (scrollLeft + Math.max(1, viewportWidth) + buffer) / pxPerSecond);
    const firstIndex = Math.max(0, Math.floor(startTime / minorStep));
    const lastIndex = Math.max(firstIndex, Math.ceil(endTime / minorStep));
    return Array.from({ length: lastIndex - firstIndex + 1 }, (_, offset) => {
      const index = firstIndex + offset;
      const time = Math.min(duration, index * minorStep);
      return { index, time, major: index % 5 === 0 };
    });
  }, [duration, majorStep, minorStep, pxPerSecond, scrollLeft, viewportWidth]);
  const visibleCameraKeyframes = cameraKeyframes.filter((group) => {
    const x = group.time * pxPerSecond;
    return x >= scrollLeft - 20 && x <= scrollLeft + viewportWidth + 20;
  });
  const updateHoverSeek = (event: ReactPointerEvent<HTMLDivElement>) => {
    const scroll = event.currentTarget.closest<HTMLElement>(".timeline-scroll");
    if (!scroll) return;
    const rect = scroll.getBoundingClientRect();
    const viewportX = Math.max(0, Math.min(scroll.clientWidth, event.clientX - rect.left));
    setHoverSeek({
      time: timelineRulerSeekTime(viewportX, scroll.scrollLeft, pxPerSecond, duration),
      alignRight: viewportX > scroll.clientWidth - 76,
    });
  };
  return (
    <div
      className="timeline-time-ruler"
      aria-label={t("タイムライン時間ルーラー")}
      title={t("ダブルクリックでカメラキーフレームを追加")}
      onPointerMove={updateHoverSeek}
      onPointerLeave={() => setHoverSeek(null)}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
    >
      {ticks.map((tick) => (
        <i key={tick.index} className={tick.major ? "major" : "minor"} style={{ left: tick.time * pxPerSecond }}>
          {tick.major && <time dateTime={`PT${tick.time}S`}>{formatRulerTime(tick.time, duration, majorStep)}</time>}
        </i>
      ))}
      {hoverSeek && (
        <span
          className={`timeline-ruler-hover-seek ${hoverSeek.alignRight ? "align-right" : ""}`}
          style={{ left: hoverSeek.time * pxPerSecond }}
          aria-hidden="true"
        >
          <output>{formatPreciseClock(hoverSeek.time)}</output>
        </span>
      )}
      {visibleCameraKeyframes.map((group) => (
        <CameraKeyframeMarker
          key={group.keyframes.map((keyframe) => keyframe.id).join(":")}
          group={group}
          duration={duration}
          fps={fps}
          pxPerSecond={pxPerSecond}
          selected={group.keyframes.some((keyframe) => selectedCameraKeyframeIds.includes(keyframe.id))}
          controller={controller}
        />
      ))}
      <SequenceEndHandle
        duration={duration}
        minimumDuration={minimumDuration}
        fps={fps}
        snapEnabled={snapEnabled}
        pxPerSecond={pxPerSecond}
        controller={controller}
      />
    </div>
  );
}

function SequenceEndHandle({
  duration,
  minimumDuration,
  fps,
  snapEnabled,
  pxPerSecond,
  controller,
}: {
  duration: number;
  minimumDuration: number;
  fps: number;
  snapEnabled: boolean;
  pxPerSecond: number;
  controller: typeof import("../core/interface").editorController;
}) {
  const { t } = useI18n();
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointerId: number; originX: number; originDuration: number; lastDuration: number } | null>(
    null,
  );

  const resolveDuration = (clientX: number, shiftKey: boolean) => {
    const active = drag.current;
    if (!active) return duration;
    const rawDuration = active.originDuration + (clientX - active.originX) / pxPerSecond;
    const snappedDuration = !snapEnabled || shiftKey ? rawDuration : Math.round(rawDuration * fps) / fps;
    return Math.max(minimumDuration, snappedDuration);
  };

  const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    drag.current = {
      pointerId: event.pointerId,
      originX: event.clientX,
      originDuration: duration,
      lastDuration: duration,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    active.lastDuration = resolveDuration(event.clientX, event.shiftKey);
    controller.updateSequenceSettings({ duration: active.lastDuration });
  };

  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (event.type !== "pointercancel") {
      active.lastDuration = resolveDuration(event.clientX, event.shiftKey);
      controller.updateSequenceSettings({ duration: active.lastDuration });
    }
    drag.current = null;
    setDragging(false);
  };

  const label = t("シーケンス終端 {time}s", { time: duration.toFixed(3) });
  return (
    <button
      type="button"
      className={`timeline-sequence-end ${dragging ? "dragging" : ""}`}
      style={{ left: duration * pxPerSecond }}
      title={`${label} · ${t("ドラッグでシーケンス長を変更 / Shiftでスナップ解除")}`}
      aria-label={label}
      onPointerDown={beginDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <i />
      {dragging && <output>{duration.toFixed(2)}s</output>}
    </button>
  );
}

function CameraKeyframeMarker({
  group,
  duration,
  fps,
  pxPerSecond,
  selected,
  controller,
}: {
  group: CameraKeyframeGroup;
  duration: number;
  fps: number;
  pxPerSecond: number;
  selected: boolean;
  controller: typeof import("../core/interface").editorController;
}) {
  const { t } = useI18n();
  const [dragging, setDragging] = useState(false);
  const begin = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const pointerId = event.pointerId;
    const originX = event.clientX;
    const originTime = group.time;
    const ids = group.keyframes.map((keyframe) => keyframe.id);
    controller.selectCameraKeyframes(ids);
    let moved = false;
    let lastTime = originTime;
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      const delta = pointer.clientX - originX;
      if (!moved && Math.abs(delta) < 3) return;
      moved = true;
      setDragging(true);
      const rawTime = Math.max(0, Math.min(duration, originTime + delta / pxPerSecond));
      lastTime = pointer.shiftKey ? rawTime : Math.round(rawTime * fps) / fps;
      controller.moveCameraKeyframes(ids, lastTime);
    };
    const end = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      if (pointer.type !== "pointercancel") {
        if (!moved) {
          if (pointer.shiftKey) controller.removeCameraKeyframes(ids);
          else controller.setTime(originTime);
        } else controller.moveCameraKeyframes(ids, lastTime);
      }
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const label = t("カメラキーフレーム {time}s（{count}項目）", {
    time: group.time.toFixed(3),
    count: group.keyframes.length,
  });
  return (
    <button
      type="button"
      className={`timeline-camera-keyframe ${selected ? "selected" : ""} ${dragging ? "dragging" : ""}`}
      style={{ left: group.time * pxPerSecond }}
      title={`${label} · ${t("ドラッグで移動 / Shift+クリックで削除")}`}
      aria-label={label}
      onPointerDown={begin}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const ids = group.keyframes.map((keyframe) => keyframe.id);
        controller.selectCameraKeyframes(ids);
        controller.openContextMenu({
          x: event.clientX,
          y: event.clientY,
          scope: "timeline",
          time: group.time,
          timelineY: 0,
          positionX: 0,
          positionY: 0,
        });
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Delete" || event.key === "Backspace")
          controller.removeCameraKeyframes(group.keyframes.map((keyframe) => keyframe.id));
        else if (event.key === "Enter" || event.key === " ") {
          controller.selectCameraKeyframes(group.keyframes.map((keyframe) => keyframe.id));
          controller.setTime(group.time);
        }
      }}
    />
  );
}

function groupCameraKeyframes(keyframes: readonly SceneKeyframe[], fps: number): CameraKeyframeGroup[] {
  const groups = new Map<number, SceneKeyframe[]>();
  for (const keyframe of keyframes) {
    if (!keyframe.property.startsWith("camera.")) continue;
    const frame = Math.round(keyframe.time * Math.max(1, fps));
    const group = groups.get(frame) ?? [];
    group.push(keyframe);
    groups.set(frame, group);
  }
  return [...groups.values()]
    .map((group) => ({
      time: group.reduce((sum, keyframe) => sum + keyframe.time, 0) / group.length,
      keyframes: group,
    }))
    .sort((left, right) => left.time - right.time);
}

function niceTimelineStep(seconds: number) {
  const exponent = Math.floor(Math.log10(Math.max(0.000001, seconds)));
  const magnitude = 10 ** exponent;
  const normalized = seconds / magnitude;
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return factor * magnitude;
}

function formatRulerTime(seconds: number, duration: number, step: number) {
  const decimals = step < 1 ? Math.min(3, Math.max(1, Math.ceil(-Math.log10(step)))) : 0;
  const scale = 10 ** decimals;
  const safe = Math.round(Math.max(0, seconds) * scale) / scale;
  const wholeSeconds = Math.floor(safe);
  const fraction = decimals
    ? `.${Math.round((safe - wholeSeconds) * scale)
        .toString()
        .padStart(decimals, "0")}`
    : "";
  const second = wholeSeconds % 60;
  const minute = Math.floor(wholeSeconds / 60) % 60;
  if (duration >= 3600)
    return `${String(Math.floor(wholeSeconds / 3600)).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}${fraction}`;
  return `${String(Math.floor(wholeSeconds / 60)).padStart(2, "0")}:${String(second).padStart(2, "0")}${fraction}`;
}

function formatClock(seconds: number) {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const second = totalSeconds % 60;
  const minute = Math.floor(totalSeconds / 60) % 60;
  const hour = Math.floor(totalSeconds / 3600);
  return [hour, minute, second].map((value) => String(value).padStart(2, "0")).join(":");
}

function formatPreciseClock(seconds: number) {
  const safe = Math.max(0, seconds);
  const centiseconds = Math.floor(safe * 100 + 0.000001) % 100;
  return `${formatClock(safe)}.${String(centiseconds).padStart(2, "0")}`;
}

function requestPreviewAction(action: "popout" | "fullscreen") {
  window.dispatchEvent(new CustomEvent("gfxutl:preview-action", { detail: action }));
}

const Clip = memo(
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
    controller: typeof import("../core/interface").editorController;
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

function TimelineMediaStrip({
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
  controller: typeof import("../core/interface").editorController;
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
    const speed = Math.max(0.01, Math.min(10, evaluateTimelineSpeed(clip, localTime) / 100));
    const sourceTime =
      asset.kind === "image"
        ? 0
        : Math.max(0, Math.min(Math.max(0, asset.duration - 0.001), clip.offset + localTime * speed));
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

function TimelineThumbnailCanvas({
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
  controller: typeof import("../core/interface").editorController;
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

function getTimelineThumbnailCanvas(
  controller: typeof import("../core/interface").editorController,
  assetId: string,
  assetRevision: string,
  time: number,
  cssHeight: number,
  signal?: AbortSignal,
) {
  if (signal?.aborted) return Promise.reject<HTMLCanvasElement>(new DOMException("Thumbnail canceled", "AbortError"));
  const scale = Math.min(2, window.devicePixelRatio || 1, 256 / Math.max(1, cssHeight));
  const width = Math.max(1, Math.round(TIMELINE_THUMBNAIL_RASTER_WIDTH * scale));
  const height = Math.max(1, Math.round(cssHeight * scale));
  const key = `${assetId}:${assetRevision}:${time.toFixed(6)}:${width}x${height}`;
  const cached = timelineThumbnailCache.get(key);
  if (cached) {
    return Promise.resolve(cached);
  }

  let pending = pendingTimelineThumbnails.get(key);
  if (!pending) {
    const requestController = new AbortController();
    pending = {
      key,
      controller: requestController,
      subscribers: 0,
      settled: false,
      promise: undefined as unknown as Promise<HTMLCanvasElement>,
    };
    const entry = pending;
    entry.promise = scheduleTimelineThumbnail(
      () => controller.getMediaThumbnail(assetId, time, { width, height }, requestController.signal),
      requestController.signal,
    )
      .then((thumbnail) => {
        const raster = thumbnail.frame ?? thumbnail.bitmap;
        if (!raster) throw new Error("Timeline thumbnail has no raster image");
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) {
          raster.close();
          throw new Error("Timeline thumbnail canvas is unavailable");
        }
        try {
          context.drawImage(raster, 0, 0, width, height);
        } finally {
          raster.close();
        }
        if (requestController.signal.aborted) throw new DOMException("Thumbnail canceled", "AbortError");
        timelineThumbnailCache.set(key, canvas, canvas.width * canvas.height * 4);
        return canvas;
      })
      .finally(() => {
        entry.settled = true;
        if (pendingTimelineThumbnails.get(key) === entry) pendingTimelineThumbnails.delete(key);
      });
    pendingTimelineThumbnails.set(key, entry);
  }
  return subscribeTimelineThumbnail(pending, signal);
}

function scheduleTimelineThumbnail<T>(request: () => Promise<T>, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Thumbnail canceled", "AbortError"));
      return;
    }
    const job: TimelineThumbnailJob = {
      started: false,
      signal,
      reject,
      run: async () => {
        if (signal?.aborted) {
          reject(new DOMException("Thumbnail canceled", "AbortError"));
          return;
        }
        try {
          resolve(await request());
        } catch (error) {
          reject(error);
        }
      },
    };
    job.onAbort = () => {
      if (job.started) return;
      const index = timelineThumbnailQueue.indexOf(job);
      if (index >= 0) timelineThumbnailQueue.splice(index, 1);
      reject(new DOMException("Thumbnail canceled", "AbortError"));
    };
    signal?.addEventListener("abort", job.onAbort, { once: true });
    timelineThumbnailQueue.push(job);
    drainTimelineThumbnailQueue();
  });
}

function drainTimelineThumbnailQueue() {
  while (activeTimelineThumbnailRequests < TIMELINE_THUMBNAIL_CONCURRENCY && timelineThumbnailQueue.length) {
    const job = timelineThumbnailQueue.shift()!;
    job.started = true;
    if (job.onAbort) job.signal?.removeEventListener("abort", job.onAbort);
    activeTimelineThumbnailRequests++;
    void job.run().finally(() => {
      activeTimelineThumbnailRequests--;
      drainTimelineThumbnailQueue();
    });
  }
}

function subscribeTimelineThumbnail(entry: PendingTimelineThumbnail, signal?: AbortSignal) {
  if (signal?.aborted) return Promise.reject<HTMLCanvasElement>(new DOMException("Thumbnail canceled", "AbortError"));
  entry.subscribers++;
  return new Promise<HTMLCanvasElement>((resolve, reject) => {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      signal?.removeEventListener("abort", onAbort);
      entry.subscribers = Math.max(0, entry.subscribers - 1);
      if (!entry.settled && entry.subscribers === 0) {
        if (pendingTimelineThumbnails.get(entry.key) === entry) pendingTimelineThumbnails.delete(entry.key);
        entry.controller.abort();
      }
    };
    const onAbort = () => {
      release();
      reject(new DOMException("Thumbnail canceled", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    void entry.promise.then(
      (canvas) => {
        if (signal?.aborted) return;
        release();
        resolve(canvas);
      },
      (error) => {
        release();
        reject(error);
      },
    );
  });
}

function thumbnailRetryDelay(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Thumbnail canceled", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Thumbnail canceled", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

function timelineThumbnailSampleStep(pxPerSecond: number, fps: number) {
  const baseStep = 1 / Math.max(1, Math.min(120, fps));
  const idealStep = TIMELINE_THUMBNAIL_WIDTH / Math.max(0.001, pxPerSecond);
  const level = Math.max(0, Math.round(Math.log2(Math.max(1, idealStep / baseStep))));
  return baseStep * 2 ** level;
}

function evaluateTimelineSpeed(clip: TimelineClip, localTime: number) {
  const keys = (clip.keyframes ?? [])
    .filter((keyframe) => keyframe.property === "speed")
    .sort((left, right) => left.time - right.time);
  if (!keys.length) return clip.speed ?? 100;
  const left = [...keys].reverse().find((keyframe) => keyframe.time <= localTime) ?? keys[0];
  const right = keys.find((keyframe) => keyframe.time >= localTime) ?? keys.at(-1)!;
  if (left === right || left.interpolation === "step") return left.value;
  let alpha = Math.max(0, Math.min(1, (localTime - left.time) / Math.max(0.000001, right.time - left.time)));
  if (left.interpolation === "smooth") alpha = alpha * alpha * (3 - 2 * alpha);
  else if (left.interpolation === "bezier") alpha = timelineCubicBezierAt(left.easing, alpha);
  return left.value + (right.value - left.value) * alpha;
}

function timelineCubicBezierAt(easing: NonNullable<TimelineClip["keyframes"]>[number]["easing"], x: number) {
  const { x1, y1, x2, y2 } = easing ?? { x1: 0.33, y1: 0, x2: 0.67, y2: 1 };
  let time = x;
  for (let index = 0; index < 6; index++) {
    const inverse = 1 - time;
    const estimate = 3 * inverse * inverse * time * x1 + 3 * inverse * time * time * x2 + time * time * time;
    const derivative = 3 * inverse * inverse * x1 + 6 * inverse * time * (x2 - x1) + 3 * time * time * (1 - x2);
    if (Math.abs(derivative) < 0.000001) break;
    time = Math.max(0, Math.min(1, time - (estimate - x) / derivative));
  }
  const inverse = 1 - time;
  return 3 * inverse * inverse * time * y1 + 3 * inverse * time * time * y2 + time * time * time;
}

function findTimelineAlignment(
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

function timelineNestingDepths(clips: readonly TimelineClip[]) {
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
