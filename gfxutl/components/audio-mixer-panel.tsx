import { Button } from "./ui/button";
import { shallowEqual, useEditor } from "../core/interface";
import { AUDIO_ROLES } from "../core/interface/audio-roles";
import { Slider } from "./ui/slider";
import { useI18n } from "../core/i18n";

const LABELS = { dialogue: "ダイアログ", music: "音楽", effects: "効果音", voiceover: "ナレーション", ambience: "環境音" } as const;

export function AudioMixerPanel() {
  const { state, controller } = useEditor((value) => ({ audioMeters: value.audioMeters, settings: value.settings }), shallowEqual);
  const { t } = useI18n();
  return <div className="audio-mixer-panel"><p className="panel-hint">{t("ロールごとにプレビューと最終ミックスの音量・ミュート・ソロを管理します。")}</p>
    {AUDIO_ROLES.map((role) => {
      const mix = state.settings.audioRoles[role];
      const meter = state.audioMeters[role];
      return <section className="audio-role-strip" key={role}>
        <header><strong>{t(LABELS[role])}</strong><div><Button variant="ghost" className={mix.muted ? "active" : ""} onClick={() => controller.updateAudioRole(role, { muted: !mix.muted })}>M</Button><Button variant="ghost" className={mix.solo ? "active" : ""} onClick={() => controller.updateAudioRole(role, { solo: !mix.solo })}>S</Button></div></header>
        <div className={`audio-role-meter ${meter.clipped ? "clipped" : ""}`} title={`${Math.round(meter.peak * 100)}%`}><i style={{ width: `${Math.max(1, meter.peak * 100)}%` }} /></div>
        <label><span>{mix.gain.toFixed(1)} dB</span><Slider min={-60} max={12} step={0.5} value={mix.gain} onChange={(event) => controller.updateAudioRole(role, { gain: Number(event.target.value) })} /></label>
      </section>;
    })}
  </div>;
}
