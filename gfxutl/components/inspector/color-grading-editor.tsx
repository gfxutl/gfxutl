import { Checkbox, Select } from "../ui/fields";

import { Button } from "../ui/button";
import { Slider } from "../ui/slider";

import { useEditor } from "../../core/interface";
import type { ColorGradingSpec, TimelineClip } from "../../core/interface";

import { resolveColorGrading } from "../../core/interface/clip-actions";

import { useI18n } from "../../core/i18n";
import { NumberField } from "./fields";
export type ColorGradingNumberKey = Exclude<keyof ColorGradingSpec, "enabled">;

export const COLOR_GRADING_PRESETS: Record<string, Partial<ColorGradingSpec>> = {
  neutral: {},
  warm: { temperature: 24, tint: 5, contrast: 8, vibrance: 12, highlights: -8 },
  cool: { temperature: -24, tint: -3, contrast: 10, saturation: -4, shadows: 8 },
  cinema: {
    contrast: 18,
    highlights: -20,
    shadows: 14,
    blacks: -10,
    saturation: -8,
    vibrance: 18,
    fade: 7,
    liftBlue: 5,
    gainRed: 7,
  },
  faded: { contrast: -12, highlights: -14, shadows: 24, blacks: 18, saturation: -18, fade: 28 },
};

export function ColorGradingEditor({ clip }: { clip: TimelineClip }) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const grading = resolveColorGrading(clip.colorGrading);
  const update = (patch: Partial<ColorGradingSpec>) =>
    controller.updateClip(clip.id, { colorGrading: { ...grading, ...patch } });
  const slider = (
    key: ColorGradingNumberKey,
    label: string,
    minimum: number,
    maximum: number,
    suffix = "",
    step = 1,
  ) => (
    <label className="range-field" key={key}>
      <span>{t(label)}</span>
      <Slider
        aria-label={t(label)}
        value={grading[key]}
        min={minimum}
        max={maximum}
        step={step}
        disabled={!grading.enabled}
        onChange={(event) => update({ [key]: Number(event.target.value) })}
      />
      <output>
        {grading[key]}
        {suffix}
      </output>
    </label>
  );
  const channel = (key: ColorGradingNumberKey, label: string) => (
    <NumberField
      key={key}
      label={label}
      value={grading[key]}
      suffix="%"
      disabled={!grading.enabled}
      onChange={(value) => update({ [key]: Math.max(-100, Math.min(100, value)) })}
    />
  );
  return (
    <div className={`color-grading-editor ${grading.enabled ? "" : "disabled"}`}>
      <div className="color-grading-toolbar">
        <label>
          <Checkbox checked={grading.enabled} onChange={(event) => update({ enabled: event.target.checked })} />{" "}
          {t("有効")}
        </label>
        <Select
          aria-label={t("カラープリセット")}
          defaultValue=""
          onChange={(event) => {
            update({
              ...resolveColorGrading(),
              ...COLOR_GRADING_PRESETS[event.target.value],
              enabled: grading.enabled,
            });
            event.currentTarget.value = "";
          }}
        >
          <option value="" disabled>
            {t("プリセット")}
          </option>
          <option value="neutral">{t("ニュートラル")}</option>
          <option value="warm">{t("ウォーム")}</option>
          <option value="cool">{t("クール")}</option>
          <option value="cinema">{t("シネマ")}</option>
          <option value="faded">{t("フェード")}</option>
        </Select>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => update({ ...resolveColorGrading(), enabled: grading.enabled })}
        >
          {t("リセット")}
        </Button>
      </div>
      <div className="color-grading-group">
        <strong>{t("基本補正")}</strong>
        {slider("exposure", "露出", -5, 5, " EV", 0.1)}
        {slider("temperature", "色温度", -100, 100)}
        {slider("tint", "色かぶり", -100, 100)}
        {slider("contrast", "コントラスト", -100, 100)}
      </div>
      <div className="color-grading-group">
        <strong>{t("トーン")}</strong>
        {slider("highlights", "ハイライト", -100, 100)}
        {slider("shadows", "シャドウ", -100, 100)}
        {slider("whites", "白レベル", -100, 100)}
        {slider("blacks", "黒レベル", -100, 100)}
      </div>
      <div className="color-grading-group">
        <strong>{t("カラー")}</strong>
        {slider("saturation", "彩度", -100, 100)}
        {slider("vibrance", "自然な彩度", -100, 100)}
        {slider("hue", "色相", -180, 180, "°")}
        {slider("fade", "フェード", 0, 100, "%")}
      </div>
      <div className="color-grading-group color-wheels">
        <strong>Lift / Gamma / Gain</strong>
        <small>{t("各トーン域の RGB バランス")}</small>
        <div className="color-channel-row">
          <b>Lift</b>
          {channel("liftRed", "R")}
          {channel("liftGreen", "G")}
          {channel("liftBlue", "B")}
        </div>
        <div className="color-channel-row">
          <b>Gamma</b>
          {channel("gammaRed", "R")}
          {channel("gammaGreen", "G")}
          {channel("gammaBlue", "B")}
        </div>
        <div className="color-channel-row">
          <b>Gain</b>
          {channel("gainRed", "R")}
          {channel("gainGreen", "G")}
          {channel("gainBlue", "B")}
        </div>
      </div>
    </div>
  );
}
