import { Button } from "./ui/button";
import {
  AUDIO_ROLES,
  type AudioMeterState,
  type AudioRole,
  type AudioRoleMix,
  type AudioRoleSettings,
} from "../core/interface/audio-roles";
import { Slider } from "./ui/slider";
import { useI18n } from "../core/i18n";

const LABELS = {
  dialogue: "ダイアログ",
  music: "音楽",
  effects: "効果音",
  voiceover: "ナレーション",
  ambience: "環境音",
} as const;

interface AudioMixerPanelProps {
  roles: AudioRoleSettings;
  meters: AudioMeterState;
  onRoleChange: (role: AudioRole, patch: Partial<AudioRoleMix>) => void;
}

export function AudioMixerPanel({ roles, meters, onRoleChange }: AudioMixerPanelProps) {
  const { t } = useI18n();
  return (
    <div className="audio-mixer-panel">
      <p className="panel-hint">{t("ロールごとにプレビューと最終ミックスの音量・ミュート・ソロを管理します。")}</p>
      {AUDIO_ROLES.map((role) => {
        const mix = roles[role];
        const meter = meters[role];
        return (
          <section className="audio-role-strip" key={role}>
            <header>
              <strong>{t(LABELS[role])}</strong>
              <div>
                <Button
                  variant="ghost"
                  className={mix.muted ? "active" : ""}
                  onClick={() => onRoleChange(role, { muted: !mix.muted })}
                >
                  M
                </Button>
                <Button
                  variant="ghost"
                  className={mix.solo ? "active" : ""}
                  onClick={() => onRoleChange(role, { solo: !mix.solo })}
                >
                  S
                </Button>
              </div>
            </header>
            <div
              className={`audio-role-meter ${meter.clipped ? "clipped" : ""}`}
              title={`${Math.round(meter.peak * 100)}%`}
            >
              <i style={{ width: `${Math.max(1, meter.peak * 100)}%` }} />
            </div>
            <label>
              <span>{mix.gain.toFixed(1)} dB</span>
              <Slider
                min={-60}
                max={12}
                step={0.5}
                value={mix.gain}
                onChange={(event) => onRoleChange(role, { gain: Number(event.target.value) })}
              />
            </label>
          </section>
        );
      })}
    </div>
  );
}
