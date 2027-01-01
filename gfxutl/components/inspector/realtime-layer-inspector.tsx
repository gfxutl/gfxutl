import { ArrowHookDownRight16Regular, Eye16Regular as Eye, EyeOff16Regular as EyeOff } from "@fluentui/react-icons";
import { Button } from "../ui/button";

import type { TimelineClip } from "../../core/interface";

import { useI18n } from "../../core/i18n";
import { isVisualClip } from "./options";
export function RealtimeLayerInspector({
  clips,
  currentTime,
  fps,
  selectedClipId,
  onSelect,
  onToggleVisibility,
}: {
  clips: TimelineClip[];
  currentTime: number;
  fps: number;
  selectedClipId: string | null;
  onSelect: (id: string) => void;
  onToggleVisibility: (id: string, visible: boolean) => void;
}) {
  const { t } = useI18n();
  const names = new Map(clips.map((clip) => [clip.id, clip.name]));
  const activeLayers = clips
    .filter((clip) => clip.kind !== "group" && currentTime >= clip.start && currentTime < clip.start + clip.duration)
    .sort((a, b) => (b.positionZ ?? 0) - (a.positionZ ?? 0));
  const frame = Math.max(0, Math.floor(currentTime * fps));
  const kindLabel: Record<TimelineClip["kind"], string> = {
    video: t("映像"),
    audio: t("音声"),
    title: t("テキスト"),
    object: "3D",
    filter: t("フィルター"),
    group: t("グループ"),
  };
  return (
    <div className="realtime-layer-inspector" data-active-layers={activeLayers.length}>
      <div className="layer-inspector-head">
        <div>
          <span className="layer-live">
            <i />
            LIVE
          </span>
          <time dateTime={`PT${currentTime}S`}>{formatLayerTime(currentTime, fps)}</time>
        </div>
        <small>{frame} FRAME</small>
      </div>
      <div className="layer-inspector-summary">
        <span>{t("再生ヘッド上のレイヤー")}</span>
        <strong>{activeLayers.length}</strong>
      </div>
      {activeLayers.length === 0 ? (
        <div className="layer-inspector-empty">
          <span>NO ACTIVE LAYERS</span>
          <small>{t("再生ヘッドをクリップの上へ移動してください")}</small>
        </div>
      ) : (
        <div className="layer-inspector-list">
          {activeLayers.map((clip, index) => {
            const elapsed = Math.max(0, currentTime - clip.start);
            const progress = Math.max(0, Math.min(100, (elapsed / Math.max(0.001, clip.duration)) * 100));
            const hidden = clip.visible === false;
            return (
              <div
                className={`layer-inspector-item ${clip.id === selectedClipId ? "selected" : ""} ${hidden ? "hidden" : ""}`}
                key={clip.id}
              >
                <Button
                  variant="ghost"
                  type="button"
                  className="layer-inspector-select"
                  aria-label={t("{name}レイヤーを選択", { name: clip.name })}
                  aria-pressed={clip.id === selectedClipId}
                  onClick={() => onSelect(clip.id)}
                >
                  <span className="layer-rank">{String(index + 1).padStart(2, "0")}</span>
                  <span className="layer-color" style={{ background: clip.color }} />
                  <span className="layer-main">
                    <span className="layer-name">
                      <strong>{clip.name}</strong>
                      <small>
                        {kindLabel[clip.kind]}
                        {hidden ? ` · ${t("非表示")}` : ""}
                      </small>
                    </span>
                    <span className="layer-progress">
                      <i style={{ width: `${progress}%`, background: clip.color }} />
                    </span>
                    <span className="layer-metrics">
                      <span>Y {Math.round(clip.y)}</span>
                      <span>Z {(clip.positionZ ?? 0).toFixed(1)}</span>
                      <span>3D L{clip.layer ?? 0}</span>
                      <span>
                        {elapsed.toFixed(2)} / {clip.duration.toFixed(2)}s
                      </span>
                    </span>
                    {(clip.groupId || clip.parentId) && (
                      <span className="layer-parent">
                        <ArrowHookDownRight16Regular />
                        {names.get(clip.groupId ?? clip.parentId!) ?? t("親レイヤー")}
                      </span>
                    )}
                  </span>
                </Button>
                {isVisualClip(clip) && (
                  <Button
                    variant="ghost"
                    type="button"
                    className={`layer-visibility-toggle ${hidden ? "off" : ""}`}
                    aria-label={t("{name}を{state}にする", { name: clip.name, state: t(hidden ? "表示" : "非表示") })}
                    aria-pressed={!hidden}
                    title={t(hidden ? "非表示（クリックで表示）" : "表示中（クリックで非表示）")}
                    onClick={() => onToggleVisibility(clip.id, hidden)}
                  >
                    {hidden ? <EyeOff /> : <Eye />}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function formatLayerTime(seconds: number, fps: number) {
  const safeFps = Math.max(1, fps);
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(wholeSeconds / 60);
  const remainder = wholeSeconds % 60;
  const frames = Math.floor(Math.max(0, seconds - wholeSeconds) * safeFps);
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}
