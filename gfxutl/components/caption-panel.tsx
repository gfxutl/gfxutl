import { Input, Textarea } from "./ui/fields";
import { Add16Regular as Plus, ArrowDownload16Regular as Download, ArrowUpload16Regular as Upload, Delete16Regular as Trash } from "@fluentui/react-icons";
import { shallowEqual, useEditor } from "../core/interface";
import { Button } from "./ui/button";
import { useI18n } from "../core/i18n";

export function CaptionPanel() {
  const { state, controller } = useEditor((value) => ({ clips: value.clips, currentTime: value.currentTime }), shallowEqual);
  const { t } = useI18n();
  const captions = state.clips.filter((clip) => clip.caption).sort((a, b) => a.start - b.start);
  return <div className="caption-panel">
    <div className="panel-action-row"><Button size="sm" onClick={() => controller.addCaption()}><Plus />{t("字幕を追加")}</Button><Button size="sm" variant="ghost" onClick={controller.importCaptions}><Upload />SRT/VTT</Button><Button size="sm" variant="ghost" onClick={controller.exportCaptions}><Download />SRT</Button><Button size="sm" variant="ghost" onClick={() => void controller.transcribeSelectedClip()}>{t("選択クリップを文字起こし")}</Button></div>
    <p className="panel-hint">{t("字幕は2Dテキストとしてプレビューと映像書き出しに焼き込まれます。SRTとしても書き出せます。")}</p>
    <div className="caption-list">{captions.length ? captions.map((clip) => <div className={`caption-row ${state.currentTime >= clip.start && state.currentTime < clip.start + clip.duration ? "active" : ""}`} key={clip.id}>
      <Button variant="ghost" className="caption-time" onClick={() => controller.setTime(clip.start)}>{formatTime(clip.start)}</Button>
      <Textarea aria-label={t("字幕テキスト")} value={clip.text ?? ""} onChange={(event) => controller.updateClip(clip.id, { text: event.target.value, name: event.target.value.split("\n")[0].slice(0, 36) })} />
      <div className="caption-timing"><Input aria-label={t("開始時間")} type="number" min={0} step={0.01} value={clip.start} onChange={(event) => controller.resizeStaticClip(clip.id, Number(event.target.value), clip.duration)} /><Input aria-label={t("長さ")} type="number" min={0.03} step={0.01} value={clip.duration} onChange={(event) => controller.resizeStaticClip(clip.id, clip.start, Number(event.target.value))} /><Button size="icon" variant="ghost" aria-label={t("字幕を削除")} onClick={() => { controller.selectClip(clip.id); controller.removeSelection(); }}><Trash /></Button></div>
    </div>) : <div className="metadata-empty">{t("字幕はまだありません")}</div>}</div>
  </div>;
}

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;
}
