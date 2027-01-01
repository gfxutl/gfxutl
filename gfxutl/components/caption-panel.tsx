import { Input, Textarea } from "./ui/fields";
import {
  Add16Regular as Plus,
  ArrowDownload16Regular as Download,
  ArrowUpload16Regular as Upload,
  Delete16Regular as Trash,
} from "@fluentui/react-icons";
import type { TimelineClip } from "../core/interface/types";
import { Button } from "./ui/button";
import { useI18n } from "../core/i18n";

interface CaptionPanelProps {
  captions: TimelineClip[];
  currentTime: number;
  onAdd: () => void;
  onImport: () => void;
  onExport: () => void;
  onTranscribe: () => void | Promise<void>;
  onSeek: (time: number) => void;
  onUpdate: (id: string, patch: Partial<TimelineClip>) => void;
  onResize: (id: string, start: number, duration: number) => void;
  onRemove: (id: string) => void;
}

export function CaptionPanel({
  captions: sourceCaptions,
  currentTime,
  onAdd,
  onImport,
  onExport,
  onTranscribe,
  onSeek,
  onUpdate,
  onResize,
  onRemove,
}: CaptionPanelProps) {
  const { t } = useI18n();
  const captions = [...sourceCaptions].sort((a, b) => a.start - b.start);
  return (
    <div className="caption-panel">
      <div className="panel-action-row">
        <Button size="sm" onClick={onAdd}>
          <Plus />
          {t("字幕を追加")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onImport}>
          <Upload />
          SRT/VTT
        </Button>
        <Button size="sm" variant="ghost" onClick={onExport}>
          <Download />
          SRT
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void onTranscribe()}>
          {t("選択クリップを文字起こし")}
        </Button>
      </div>
      <p className="panel-hint">
        {t("字幕は2Dテキストとしてプレビューと映像書き出しに焼き込まれます。SRTとしても書き出せます。")}
      </p>
      <div className="caption-list">
        {captions.length ? (
          captions.map((clip) => (
            <div
              className={`caption-row ${currentTime >= clip.start && currentTime < clip.start + clip.duration ? "active" : ""}`}
              key={clip.id}
            >
              <Button variant="ghost" className="caption-time" onClick={() => onSeek(clip.start)}>
                {formatTime(clip.start)}
              </Button>
              <Textarea
                aria-label={t("字幕テキスト")}
                value={clip.text ?? ""}
                onChange={(event) =>
                  onUpdate(clip.id, { text: event.target.value, name: event.target.value.split("\n")[0].slice(0, 36) })
                }
              />
              <div className="caption-timing">
                <Input
                  aria-label={t("開始時間")}
                  type="number"
                  min={0}
                  step={0.01}
                  value={clip.start}
                  onChange={(event) => onResize(clip.id, Number(event.target.value), clip.duration)}
                />
                <Input
                  aria-label={t("長さ")}
                  type="number"
                  min={0.03}
                  step={0.01}
                  value={clip.duration}
                  onChange={(event) => onResize(clip.id, clip.start, Number(event.target.value))}
                />
                <Button size="icon" variant="ghost" aria-label={t("字幕を削除")} onClick={() => onRemove(clip.id)}>
                  <Trash />
                </Button>
              </div>
            </div>
          ))
        ) : (
          <div className="metadata-empty">{t("字幕はまだありません")}</div>
        )}
      </div>
    </div>
  );
}

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;
}
