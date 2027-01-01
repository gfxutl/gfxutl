import {
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import type { SceneKeyframe } from "../../core/interface";
import { useI18n } from "../../core/i18n";

import { timelineRulerSeekTime } from "../../core/interface/timeline-ruler-seek";

import { CameraKeyframeGroup } from "./layout";
export function TimelineRuler({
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
  controller: import("../../core/interface").EditorController;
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

export function SequenceEndHandle({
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
  controller: import("../../core/interface").EditorController;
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

export function CameraKeyframeMarker({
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
  controller: import("../../core/interface").EditorController;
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

export function groupCameraKeyframes(keyframes: readonly SceneKeyframe[], fps: number): CameraKeyframeGroup[] {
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

export function niceTimelineStep(seconds: number) {
  const exponent = Math.floor(Math.log10(Math.max(0.000001, seconds)));
  const magnitude = 10 ** exponent;
  const normalized = seconds / magnitude;
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return factor * magnitude;
}

export function formatRulerTime(seconds: number, duration: number, step: number) {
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

export function formatClock(seconds: number) {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const second = totalSeconds % 60;
  const minute = Math.floor(totalSeconds / 60) % 60;
  const hour = Math.floor(totalSeconds / 3600);
  return [hour, minute, second].map((value) => String(value).padStart(2, "0")).join(":");
}

export function formatPreciseClock(seconds: number) {
  const safe = Math.max(0, seconds);
  const centiseconds = Math.floor(safe * 100 + 0.000001) % 100;
  return `${formatClock(safe)}.${String(centiseconds).padStart(2, "0")}`;
}
