import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import type { EditorLayout } from "../core/interface";
import { shallowEqual, useEditor } from "../core/interface";
import { useI18n } from "../core/i18n";
import { createAnimationFrameBatch, PANEL_RESIZE_END_EVENT } from "../core/interface/panel-resize-session";

type ResizeKey = keyof EditorLayout;

const labels: Record<ResizeKey, string> = {
  leftPanelWidth: "メディアパネルの幅",
  rightPanelWidth: "インスペクタの幅",
  timelineHeight: "タイムラインの高さ",
};

const cssVariables: Record<ResizeKey, string> = {
  leftPanelWidth: "--left-w",
  rightPanelWidth: "--right-w",
  timelineHeight: "--timeline-h",
};

export function PanelResizers() {
  const { state, controller } = useEditor((value) => ({ layout: value.layout }), shallowEqual);
  const { t } = useI18n();

  const clampSize = (key: ResizeKey, value: number) => {
    if (key === "timelineHeight") {
      return Math.max(190, Math.min(value, Math.min(520, window.innerHeight - 300)));
    }
    const other = key === "leftPanelWidth" ? state.layout.rightPanelWidth : state.layout.leftPanelWidth;
    return Math.max(210, Math.min(value, Math.min(460, window.innerWidth - other - 520)));
  };

  const beginResize = (key: ResizeKey, event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    const startValue = state.layout[key];
    const orientation = key === "timelineHeight" ? "ns" : "ew";
    const root = document.getElementById("main");
    let finalValue = startValue;
    const layoutUpdates = createAnimationFrameBatch(
      window.requestAnimationFrame.bind(window),
      window.cancelAnimationFrame.bind(window),
      (value: number) => root?.style.setProperty(cssVariables[key], `${value}px`),
    );
    document.body.classList.add("is-resizing", `is-resizing-${orientation}`);

    const move = (pointer: PointerEvent) => {
      const delta =
        key === "timelineHeight"
          ? startY - pointer.clientY
          : key === "rightPanelWidth"
            ? startX - pointer.clientX
            : pointer.clientX - startX;
      finalValue = Math.round(clampSize(key, startValue + delta));
      layoutUpdates.schedule(finalValue);
    };
    const end = () => {
      layoutUpdates.flush();
      controller.setLayout({ [key]: finalValue }, true);
      document.body.classList.remove("is-resizing", `is-resizing-${orientation}`);
      window.dispatchEvent(new Event(PANEL_RESIZE_END_EVENT));
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
    window.addEventListener("pointercancel", end, { once: true });
  };

  const nudge = (key: ResizeKey, event: KeyboardEvent<HTMLDivElement>) => {
    const direction =
      event.key === "ArrowLeft" || event.key === "ArrowDown"
        ? -1
        : event.key === "ArrowRight" || event.key === "ArrowUp"
          ? 1
          : 0;
    if (!direction) return;
    event.preventDefault();
    const signedDirection =
      key === "rightPanelWidth" && (event.key === "ArrowLeft" || event.key === "ArrowRight") ? -direction : direction;
    controller.setLayout({ [key]: clampSize(key, state.layout[key] + signedDirection * 8) }, true);
  };

  const splitter = (key: ResizeKey, orientation: "vertical" | "horizontal") => (
    <div
      className={`panel-resizer resizer-${key}`}
      role="separator"
      aria-label={t(labels[key])}
      aria-orientation={orientation}
      aria-valuenow={state.layout[key]}
      tabIndex={0}
      onPointerDown={(event) => beginResize(key, event)}
      onDoubleClick={() => controller.resetLayout(key)}
      onKeyDown={(event) => nudge(key, event)}
    />
  );

  return (
    <>
      {splitter("leftPanelWidth", "vertical")}
      {splitter("rightPanelWidth", "vertical")}
      {splitter("timelineHeight", "horizontal")}
    </>
  );
}
