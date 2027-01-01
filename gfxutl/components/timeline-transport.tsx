import { Toolbar, ToolbarButton, ToolbarDivider } from "@fluentui/react-components";
import {
  ArrowRepeatAll16Regular,
  ChevronDoubleLeft16Regular,
  ChevronDoubleRight16Regular,
  FullScreenMaximize16Regular,
  Next16Regular,
  Open16Regular,
  Pause16Regular,
  Play16Regular,
  Previous16Regular,
} from "@fluentui/react-icons";
import type { ReactNode } from "react";

import { useI18n } from "../core/i18n";

type TimelineTransportProps = {
  children: ReactNode;
  duration: number;
  durationLabel: string;
  playing: boolean;
  loopPlayback: boolean;
  onSeek: (time: number) => void;
  onNudge: (frames: number) => void;
  onTogglePlayback: () => void;
  onToggleLoop: () => void;
  onPreviewAction: (action: "popout" | "fullscreen") => void;
};

export function TimelineTransport({
  children,
  duration,
  durationLabel,
  playing,
  loopPlayback,
  onSeek,
  onNudge,
  onTogglePlayback,
  onToggleLoop,
  onPreviewAction,
}: TimelineTransportProps) {
  const { t } = useI18n();
  return (
    <Toolbar className="timeline-transport-pill" size="small" aria-label={t("タイムライン再生コントロール")}>
      {children}
      <div className="timeline-pill-expanded">
        <span className="timeline-pill-duration">/ {durationLabel}</span>
        <ToolbarDivider />
        <ToolbarButton
          icon={<Previous16Regular />}
          title={t("先頭へ")}
          aria-label={t("先頭へ")}
          onClick={() => onSeek(0)}
        />
        <ToolbarButton
          icon={<ChevronDoubleLeft16Regular />}
          title={t("1フレーム戻る")}
          aria-label={t("1フレーム戻る")}
          onClick={() => onNudge(-1)}
        />
        <ToolbarButton
          className="play-button"
          icon={playing ? <Pause16Regular /> : <Play16Regular />}
          title={t(playing ? "一時停止" : "再生")}
          aria-label={t(playing ? "一時停止" : "再生")}
          onClick={onTogglePlayback}
        />
        <ToolbarButton
          icon={<ChevronDoubleRight16Regular />}
          title={t("1フレーム進む")}
          aria-label={t("1フレーム進む")}
          onClick={() => onNudge(1)}
        />
        <ToolbarButton
          icon={<Next16Regular />}
          title={t("末尾へ")}
          aria-label={t("末尾へ")}
          onClick={() => onSeek(duration)}
        />
        <ToolbarDivider />
        <ToolbarButton
          icon={<ArrowRepeatAll16Regular />}
          title={`${t("出力範囲をループ")} ${loopPlayback ? "ON" : "OFF"}`}
          aria-label={t("出力範囲をループ")}
          aria-pressed={loopPlayback}
          onClick={onToggleLoop}
        />
        <ToolbarButton
          icon={<Open16Regular />}
          title={t("別ウィンドウで表示")}
          aria-label={t("プレビューを別ウィンドウで表示")}
          onClick={() => onPreviewAction("popout")}
        />
        <ToolbarButton
          icon={<FullScreenMaximize16Regular />}
          title={t("フルスクリーン")}
          aria-label={t("プレビューをフルスクリーン表示")}
          onClick={() => onPreviewAction("fullscreen")}
        />
      </div>
    </Toolbar>
  );
}
