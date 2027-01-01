import { Tab, TabList, Toolbar, ToolbarButton } from "@fluentui/react-components";
import {
  ArrowRedo16Regular,
  ArrowUndo16Regular,
  ChevronDoubleLeft16Regular,
  ChevronDoubleRight16Regular,
  Pause16Regular,
  Play16Regular,
  ZoomIn16Regular,
  ZoomOut16Regular,
} from "@fluentui/react-icons";
import { InspectorPanel } from "./inspector-panel";
import { MediaPanel } from "./media-panel";
import { TimelinePanel } from "./timeline-panel";
import { useId, useState, type DragEvent } from "react";

import { shallowEqual, useEditor } from "../core/interface";
import { useI18n } from "../core/i18n";

const panes = [
  { value: "timeline", label: "タイムライン" },
  { value: "media", label: "メディア" },
  { value: "inspector", label: "プロパティ" },
] as const;

export function CompositePanel() {
  const [activePane, setActivePane] = useState<(typeof panes)[number]["value"]>("timeline");
  const id = useId();
  const { t } = useI18n();
  const revealTimelineForMediaDrag = (event: DragEvent<HTMLButtonElement>) => {
    // Drag data is protected until drop; its types remain readable while hovering.
    if (
      !event.dataTransfer.types.some(
        (type) => type === "application/x-gfxutl-asset" || type === "application/x-gfxutl-path",
      )
    )
      return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setActivePane("timeline");
  };
  return (
    <section className="composite-panel" data-active-pane={activePane} aria-label={t("下部ペイン")}>
      <div className="mobile-pane-header">
        <MobileEditingToolbar />
      </div>
      {/* Keep every pane mounted so tab changes preserve recording, scroll and form state. */}
      {panes.map(({ value }) => (
        <div
          key={value}
          className="composite-content"
          data-pane={value}
          id={`${id}-pane-${value}`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${value}`}
        >
          {value === "timeline" ? <TimelinePanel /> : value === "media" ? <MediaPanel /> : <InspectorPanel />}
        </div>
      ))}
      <TabList
        className="composite-tabs"
        selectedValue={activePane}
        aria-label={t("下部ペイン")}
        onTabSelect={(_, data) => setActivePane(data.value as typeof activePane)}
      >
        {panes.map(({ value, label }) => (
          <Tab
            key={value}
            value={value}
            id={`${id}-tab-${value}`}
            aria-controls={`${id}-pane-${value}`}
            onDragEnter={value === "timeline" ? revealTimelineForMediaDrag : undefined}
            onDragOver={value === "timeline" ? revealTimelineForMediaDrag : undefined}
          >
            {t(label)}
          </Tab>
        ))}
      </TabList>
    </section>
  );
}

function MobileEditingToolbar() {
  const { state, controller } = useEditor(
    (value) => ({
      playing: value.playing,
      canUndo: value.canUndo,
      canRedo: value.canRedo,
      zoom: value.zoom,
    }),
    shallowEqual,
  );
  const { t } = useI18n();
  return (
    <Toolbar className="mobile-editing-toolbar" aria-label={t("編集コントロール")}>
      <ToolbarButton
        icon={<ChevronDoubleLeft16Regular />}
        aria-label={t("1フレーム戻る")}
        title={t("1フレーム戻る")}
        onClick={() => controller.nudge(-1)}
      />
      <ToolbarButton
        icon={state.playing ? <Pause16Regular /> : <Play16Regular />}
        aria-label={t(state.playing ? "一時停止" : "再生")}
        title={t(state.playing ? "一時停止" : "再生")}
        onClick={controller.togglePlayback}
      />
      <ToolbarButton
        icon={<ChevronDoubleRight16Regular />}
        aria-label={t("1フレーム進む")}
        title={t("1フレーム進む")}
        onClick={() => controller.nudge(1)}
      />
      <MobileClock />
      <ToolbarButton
        icon={<ArrowUndo16Regular />}
        aria-label={t("元に戻す")}
        title={t("元に戻す")}
        disabled={!state.canUndo}
        onClick={controller.undo}
      />
      <ToolbarButton
        icon={<ArrowRedo16Regular />}
        aria-label={t("やり直す")}
        title={t("やり直す")}
        disabled={!state.canRedo}
        onClick={controller.redo}
      />
      <ToolbarButton
        icon={<ZoomOut16Regular />}
        aria-label={t("タイムラインを縮小")}
        title={t("タイムラインを縮小")}
        onClick={() => controller.setZoom(state.zoom / 1.5)}
      />
      <ToolbarButton
        icon={<ZoomIn16Regular />}
        aria-label={t("タイムラインを拡大")}
        title={t("タイムラインを拡大")}
        onClick={() => controller.setZoom(state.zoom * 1.5)}
      />
    </Toolbar>
  );
}

function MobileClock() {
  const { state: time } = useEditor((value) => value.currentTime);
  const clock =
    [Math.floor(time / 3600), Math.floor(time / 60) % 60, Math.floor(time) % 60]
      .map((value) => String(value).padStart(2, "0"))
      .join(":") + `.${String(Math.floor(time * 100 + 0.000001) % 100).padStart(2, "0")}`;
  return <time dateTime={`PT${time}S`}>{clock}</time>;
}
