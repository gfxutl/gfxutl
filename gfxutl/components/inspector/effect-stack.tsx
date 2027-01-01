import { effectParameterControl } from "../../core/domain/effect-catalog";
import { EFFECT_DEFINITIONS, EFFECT_KINDS } from "../../core/domain/effect-catalog";

import { Checkbox, Select } from "../ui/fields";
import {
  Add16Regular as Plus,
  ArrowDown16Regular as ArrowDown,
  ArrowUp16Regular as ArrowUp,
  Delete16Regular as Trash2,
  Eye16Regular as Eye,
  EyeOff16Regular as EyeOff,
  Options16Regular as SlidersHorizontal,
} from "@fluentui/react-icons";
import { Button } from "../ui/button";
import { Slider } from "../ui/slider";
import { ColorPickerField } from "../ui/color-picker-field";

import { useState } from "react";
import { useEditor } from "../../core/interface";
import type { ClipEffect, ClipEffectKind } from "../../core/interface";

import { useI18n } from "../../core/i18n";
import { NumberField } from "./fields";
export function EffectColorField({
  clipId,
  effect,
  prefix = "",
  fallback,
  label = "色",
}: {
  clipId: string;
  effect: ClipEffect;
  prefix?: string;
  fallback?: readonly number[];
  label?: string;
}) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const defaults = fallback ?? (prefix === "target" ? [0, 0, 100] : [100, 100, 100]);
  const channels = ["red", "green", "blue"] as const;
  const value = `#${channels
    .map((channel, index) =>
      Math.round((Math.max(0, Math.min(100, effect.params[`${prefix}${channel}`] ?? defaults[index])) * 255) / 100)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
  return (
    <ColorPickerField
      key={`${clipId}:${effect.id}:${prefix}`}
      label={t(label)}
      value={value}
      onChange={(hex) => {
        const params = { ...effect.params };
        channels.forEach((channel, index) => {
          params[`${prefix}${channel}`] = (Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255) * 100;
        });
        controller.updateEffect(clipId, effect.id, { params });
      }}
    />
  );
}

export function EffectStack({
  clipId,
  effects,
  embedded = false,
}: {
  clipId: string;
  effects: ClipEffect[];
  embedded?: boolean;
}) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const [kind, setKind] = useState<ClipEffectKind>("brightness");
  const updateParam = (effect: ClipEffect, key: string, value: number) =>
    controller.updateEffect(clipId, effect.id, { params: { ...effect.params, [key]: value } });
  return (
    <div className={`${embedded ? "embedded-property-stack" : "inspector-section"} effect-stack`}>
      <div className={embedded ? "embedded-stack-heading" : "section-title"}>
        <SlidersHorizontal />
        <span>{t("効果要素")}</span>
        <small>{effects.length}</small>
      </div>
      <div className="effect-add-row">
        <Select
          aria-label={t("追加する効果")}
          value={kind}
          onChange={(event) => setKind(event.target.value as ClipEffectKind)}
        >
          {["基本", "色・光", "キー・輪郭", "ぼかし・変形"].map((group) => (
            <optgroup key={group} label={t(group)}>
              {EFFECT_KINDS.filter((kind) => EFFECT_DEFINITIONS[kind].group === group).map((kind) => (
                <option key={kind} value={kind}>
                  {t(EFFECT_DEFINITIONS[kind].labelKey)}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
        <Button size="icon" aria-label={t("効果を追加")} onClick={() => controller.addEffect(clipId, kind)}>
          <Plus />
        </Button>
      </div>
      <div className="effect-list">
        {effects.length === 0 && <div className="effect-empty">{t("効果を追加すると上から順に合成されます")}</div>}
        {effects.map((effect, index) => (
          <div
            className={`effect-card ${effect.enabled ? "" : "disabled"}`}
            key={effect.id}
            data-effect-kind={effect.kind}
          >
            <div className="effect-card-header">
              <Button
                variant="ghost"
                className="effect-enable"
                aria-label={t("{name}を{state}化", { name: effect.name, state: t(effect.enabled ? "無効" : "有効") })}
                onClick={() => controller.updateEffect(clipId, effect.id, { enabled: !effect.enabled })}
              >
                {effect.enabled ? <Eye /> : <EyeOff />}
              </Button>
              <span className="effect-order">{String(index + 1).padStart(2, "0")}</span>
              <strong>{effect.name}</strong>
              <Button
                variant="ghost"
                aria-label={t("上へ")}
                disabled={index === 0}
                onClick={() => controller.moveEffect(clipId, effect.id, -1)}
              >
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                aria-label={t("下へ")}
                disabled={index === effects.length - 1}
                onClick={() => controller.moveEffect(clipId, effect.id, 1)}
              >
                <ArrowDown />
              </Button>
              <Button
                variant="ghost"
                aria-label={t("効果を削除")}
                onClick={() => controller.removeEffect(clipId, effect.id)}
              >
                <Trash2 />
              </Button>
            </div>
            {effect.enabled && (
              <div className="effect-params">
                {effect.kind === "transform" && (
                  <>
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "x").labelKey}
                        value={effect.params.x ?? 0}
                        onChange={(value) => updateParam(effect, "x", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "y").labelKey}
                        value={effect.params.y ?? 0}
                        onChange={(value) => updateParam(effect, "y", value)}
                      />
                    </div>
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "scale").labelKey}
                        suffix={effectParameterControl(effect.kind, "scale").suffix}
                        value={effect.params.scale ?? 100}
                        onChange={(value) => updateParam(effect, "scale", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "rotation").labelKey}
                        suffix={effectParameterControl(effect.kind, "rotation").suffix}
                        value={effect.params.rotation ?? 0}
                        onChange={(value) => updateParam(effect, "rotation", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "meshDeform" && (
                  <>
                    <label className="range-field">
                      <span>{t("変形量")}</span>
                      <Slider
                        value={effect.params.amount ?? 25}
                        min={effectParameterControl(effect.kind, "amount").min}
                        max={effectParameterControl(effect.kind, "amount").max}
                        onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                      />
                      <output>{effect.params.amount ?? 25}%</output>
                    </label>
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "frequency").labelKey}
                        value={effect.params.frequency ?? 2}
                        onChange={(value) => updateParam(effect, "frequency", Math.max(0, value))}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "angle").labelKey}
                        suffix={effectParameterControl(effect.kind, "angle").suffix}
                        value={effect.params.angle ?? 0}
                        onChange={(value) => updateParam(effect, "angle", value)}
                      />
                    </div>
                    <NumberField
                      label={effectParameterControl(effect.kind, "phase").labelKey}
                      suffix={effectParameterControl(effect.kind, "phase").suffix}
                      value={effect.params.phase ?? 0}
                      onChange={(value) => updateParam(effect, "phase", value)}
                    />
                  </>
                )}
                {effect.kind === "brightness" && (
                  <label className="range-field">
                    <span>{t("明るさ")}</span>
                    <Slider
                      value={effect.params.amount ?? 0}
                      min={effectParameterControl(effect.kind, "amount").min}
                      max={effectParameterControl(effect.kind, "amount").max}
                      onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                    />
                    <output>{effect.params.amount ?? 0}</output>
                  </label>
                )}
                {effect.kind === "contrast" && (
                  <label className="range-field">
                    <span>{t("コントラスト")}</span>
                    <Slider
                      value={effect.params.amount ?? 0}
                      min={effectParameterControl(effect.kind, "amount").min}
                      max={effectParameterControl(effect.kind, "amount").max}
                      onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                    />
                    <output>{effect.params.amount ?? 0}</output>
                  </label>
                )}
                {effect.kind === "saturation" && (
                  <label className="range-field">
                    <span>{t("彩度")}</span>
                    <Slider
                      value={effect.params.amount ?? 100}
                      min={effectParameterControl(effect.kind, "amount").min}
                      max={effectParameterControl(effect.kind, "amount").max}
                      onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                    />
                    <output>{effect.params.amount ?? 100}%</output>
                  </label>
                )}
                {effect.kind === "gamma" && (
                  <label className="range-field">
                    <span>{t("ガンマ")}</span>
                    <Slider
                      value={effect.params.amount ?? 100}
                      min={effectParameterControl(effect.kind, "amount").min}
                      max={effectParameterControl(effect.kind, "amount").max}
                      onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                    />
                    <output>{effect.params.amount ?? 100}%</output>
                  </label>
                )}
                {effect.kind === "hue" && (
                  <label className="range-field">
                    <span>{t("色相")}</span>
                    <Slider
                      value={effect.params.angle ?? 0}
                      min={effectParameterControl(effect.kind, "angle").min}
                      max={effectParameterControl(effect.kind, "angle").max}
                      onChange={(event) => updateParam(effect, "angle", Number(event.target.value))}
                    />
                    <output>{effect.params.angle ?? 0}°</output>
                  </label>
                )}
                {effect.kind === "tint" && <EffectColorField clipId={clipId} effect={effect} />}
                {effect.kind === "opacity" && (
                  <label className="range-field">
                    <span>{t("透明度")}</span>
                    <Slider
                      value={effect.params.amount ?? 100}
                      min={effectParameterControl(effect.kind, "amount").min}
                      max={effectParameterControl(effect.kind, "amount").max}
                      onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                    />
                    <output>{effect.params.amount ?? 100}%</output>
                  </label>
                )}
                {effect.kind === "chromaKey" && (
                  <>
                    <EffectColorField clipId={clipId} effect={effect} fallback={[0, 100, 0]} />
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "threshold").labelKey}
                        value={effect.params.threshold ?? 20}
                        suffix={effectParameterControl(effect.kind, "threshold").suffix}
                        onChange={(value) => updateParam(effect, "threshold", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "softness").labelKey}
                        value={effect.params.softness ?? 10}
                        suffix={effectParameterControl(effect.kind, "softness").suffix}
                        onChange={(value) => updateParam(effect, "softness", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "vignette" && (
                  <div className="field-grid">
                    <NumberField
                      label={effectParameterControl(effect.kind, "amount").labelKey}
                      value={effect.params.amount ?? 35}
                      suffix={effectParameterControl(effect.kind, "amount").suffix}
                      onChange={(value) => updateParam(effect, "amount", value)}
                    />
                    <NumberField
                      label={effectParameterControl(effect.kind, "size").labelKey}
                      value={effect.params.size ?? 65}
                      suffix={effectParameterControl(effect.kind, "size").suffix}
                      onChange={(value) => updateParam(effect, "size", value)}
                    />
                  </div>
                )}
                {effect.kind === "pixelate" && (
                  <NumberField
                    label={effectParameterControl(effect.kind, "size").labelKey}
                    value={effect.params.size ?? 8}
                    onChange={(value) => updateParam(effect, "size", Math.max(1, value))}
                  />
                )}
                {effect.kind === "monochrome" && (
                  <>
                    <NumberField
                      label={effectParameterControl(effect.kind, "amount").labelKey}
                      value={effect.params.amount ?? 100}
                      suffix={effectParameterControl(effect.kind, "amount").suffix}
                      onChange={(value) => updateParam(effect, "amount", Math.max(0, Math.min(100, value)))}
                    />
                    <EffectColorField clipId={clipId} effect={effect} />
                  </>
                )}
                {effect.kind === "invert" && (
                  <>
                    <NumberField
                      label={effectParameterControl(effect.kind, "amount").labelKey}
                      value={effect.params.amount ?? 100}
                      suffix={effectParameterControl(effect.kind, "amount").suffix}
                      onChange={(value) => updateParam(effect, "amount", Math.max(0, Math.min(100, value)))}
                    />
                    <label className="checkbox-field">
                      <Checkbox
                        checked={Boolean(effect.params.alpha)}
                        onChange={(event) => updateParam(effect, "alpha", event.target.checked ? 1 : 0)}
                      />{" "}
                      {t("アルファも反転")}
                    </label>
                  </>
                )}
                {effect.kind === "colorKey" && (
                  <>
                    <EffectColorField clipId={clipId} effect={effect} />
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "threshold").labelKey}
                        value={effect.params.threshold ?? 20}
                        suffix={effectParameterControl(effect.kind, "threshold").suffix}
                        onChange={(value) => updateParam(effect, "threshold", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "softness").labelKey}
                        value={effect.params.softness ?? 10}
                        suffix={effectParameterControl(effect.kind, "softness").suffix}
                        onChange={(value) => updateParam(effect, "softness", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "luminanceKey" && (
                  <>
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "threshold").labelKey}
                        value={effect.params.threshold ?? 50}
                        suffix={effectParameterControl(effect.kind, "threshold").suffix}
                        onChange={(value) => updateParam(effect, "threshold", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "softness").labelKey}
                        value={effect.params.softness ?? 10}
                        suffix={effectParameterControl(effect.kind, "softness").suffix}
                        onChange={(value) => updateParam(effect, "softness", value)}
                      />
                    </div>
                    <label className="checkbox-field">
                      <Checkbox
                        checked={Boolean(effect.params.invert)}
                        onChange={(event) => updateParam(effect, "invert", event.target.checked ? 1 : 0)}
                      />{" "}
                      {t("明部を残す")}
                    </label>
                  </>
                )}
                {effect.kind === "colorRange" && (
                  <>
                    <span className="effect-param-caption">{t("変換元")}</span>
                    <EffectColorField clipId={clipId} effect={effect} prefix="source" />
                    <span className="effect-param-caption">{t("変換先")}</span>
                    <EffectColorField clipId={clipId} effect={effect} prefix="target" />
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "tolerance").labelKey}
                        value={effect.params.tolerance ?? 20}
                        suffix={effectParameterControl(effect.kind, "tolerance").suffix}
                        onChange={(value) => updateParam(effect, "tolerance", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "softness").labelKey}
                        value={effect.params.softness ?? 10}
                        suffix={effectParameterControl(effect.kind, "softness").suffix}
                        onChange={(value) => updateParam(effect, "softness", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "colorShift" && (
                  <div className="field-grid">
                    <NumberField
                      label={effectParameterControl(effect.kind, "amount").labelKey}
                      value={effect.params.amount ?? 4}
                      suffix={effectParameterControl(effect.kind, "amount").suffix}
                      onChange={(value) => updateParam(effect, "amount", value)}
                    />
                    <NumberField
                      label={effectParameterControl(effect.kind, "angle").labelKey}
                      value={effect.params.angle ?? 0}
                      suffix={effectParameterControl(effect.kind, "angle").suffix}
                      onChange={(value) => updateParam(effect, "angle", value)}
                    />
                  </div>
                )}
                {effect.kind === "gradient" && (
                  <>
                    <span className="effect-param-caption">{t("開始色")}</span>
                    <EffectColorField clipId={clipId} effect={effect} prefix="start" />
                    <span className="effect-param-caption">{t("終了色")}</span>
                    <EffectColorField clipId={clipId} effect={effect} prefix="end" />
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "amount").labelKey}
                        value={effect.params.amount ?? 100}
                        suffix={effectParameterControl(effect.kind, "amount").suffix}
                        onChange={(value) => updateParam(effect, "amount", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "angle").labelKey}
                        value={effect.params.angle ?? 0}
                        suffix={effectParameterControl(effect.kind, "angle").suffix}
                        onChange={(value) => updateParam(effect, "angle", value)}
                      />
                    </div>
                    <NumberField
                      label={effectParameterControl(effect.kind, "offset").labelKey}
                      value={effect.params.offset ?? 0}
                      suffix={effectParameterControl(effect.kind, "offset").suffix}
                      onChange={(value) => updateParam(effect, "offset", value)}
                    />
                  </>
                )}
                {effect.kind === "noise" && (
                  <>
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "amount").labelKey}
                        value={effect.params.amount ?? 15}
                        suffix={effectParameterControl(effect.kind, "amount").suffix}
                        onChange={(value) => updateParam(effect, "amount", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "scale").labelKey}
                        value={effect.params.scale ?? 120}
                        onChange={(value) => updateParam(effect, "scale", Math.max(1, value))}
                      />
                    </div>
                    <NumberField
                      label={effectParameterControl(effect.kind, "seed").labelKey}
                      value={effect.params.seed ?? 0}
                      onChange={(value) => updateParam(effect, "seed", value)}
                    />
                    <label className="checkbox-field">
                      <Checkbox
                        checked={Boolean(effect.params.monochrome)}
                        onChange={(event) => updateParam(effect, "monochrome", event.target.checked ? 1 : 0)}
                      />{" "}
                      {t("単色ノイズ")}
                    </label>
                  </>
                )}
                {effect.kind === "edge" && (
                  <>
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "amount").labelKey}
                        value={effect.params.amount ?? 100}
                        suffix={effectParameterControl(effect.kind, "amount").suffix}
                        onChange={(value) => updateParam(effect, "amount", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "radius").labelKey}
                        value={effect.params.radius ?? 1}
                        suffix={effectParameterControl(effect.kind, "radius").suffix}
                        onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                      />
                    </div>
                    <label className="checkbox-field">
                      <Checkbox
                        checked={Boolean(effect.params.monochrome)}
                        onChange={(event) => updateParam(effect, "monochrome", event.target.checked ? 1 : 0)}
                      />{" "}
                      {t("単色")}
                    </label>
                  </>
                )}
                {effect.kind === "sharpen" && (
                  <div className="field-grid">
                    <NumberField
                      label={effectParameterControl(effect.kind, "amount").labelKey}
                      value={effect.params.amount ?? 50}
                      suffix={effectParameterControl(effect.kind, "amount").suffix}
                      onChange={(value) => updateParam(effect, "amount", Math.max(0, value))}
                    />
                    <NumberField
                      label={effectParameterControl(effect.kind, "radius").labelKey}
                      value={effect.params.radius ?? 1}
                      suffix={effectParameterControl(effect.kind, "radius").suffix}
                      onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                    />
                  </div>
                )}
                {(effect.kind === "blur" || effect.kind === "boundaryBlur") && (
                  <div className="field-grid">
                    <NumberField
                      label={effectParameterControl(effect.kind, "radius").labelKey}
                      value={effect.params.radius ?? 4}
                      suffix={effectParameterControl(effect.kind, "radius").suffix}
                      onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                    />
                    <NumberField
                      label={effectParameterControl(effect.kind, "amount").labelKey}
                      value={effect.params.amount ?? 100}
                      suffix={effectParameterControl(effect.kind, "amount").suffix}
                      onChange={(value) => updateParam(effect, "amount", Math.max(0, Math.min(100, value)))}
                    />
                  </div>
                )}
                {effect.kind === "radialBlur" && (
                  <>
                    <NumberField
                      label={effectParameterControl(effect.kind, "amount").labelKey}
                      value={effect.params.amount ?? 12}
                      suffix={effectParameterControl(effect.kind, "amount").suffix}
                      onChange={(value) => updateParam(effect, "amount", value)}
                    />
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "centerX").labelKey}
                        value={effect.params.centerX ?? 50}
                        suffix={effectParameterControl(effect.kind, "centerX").suffix}
                        onChange={(value) => updateParam(effect, "centerX", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "centerY").labelKey}
                        value={effect.params.centerY ?? 50}
                        suffix={effectParameterControl(effect.kind, "centerY").suffix}
                        onChange={(value) => updateParam(effect, "centerY", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "directionalBlur" && (
                  <div className="field-grid">
                    <NumberField
                      label={effectParameterControl(effect.kind, "radius").labelKey}
                      value={effect.params.radius ?? 8}
                      suffix={effectParameterControl(effect.kind, "radius").suffix}
                      onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                    />
                    <NumberField
                      label={effectParameterControl(effect.kind, "angle").labelKey}
                      value={effect.params.angle ?? 0}
                      suffix={effectParameterControl(effect.kind, "angle").suffix}
                      onChange={(value) => updateParam(effect, "angle", value)}
                    />
                  </div>
                )}
                {effect.kind === "lensBlur" && (
                  <NumberField
                    label={effectParameterControl(effect.kind, "radius").labelKey}
                    value={effect.params.radius ?? 6}
                    suffix={effectParameterControl(effect.kind, "radius").suffix}
                    onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                  />
                )}
                {(effect.kind === "emission" || effect.kind === "glow") && (
                  <>
                    <EffectColorField clipId={clipId} effect={effect} />
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "amount").labelKey}
                        value={effect.params.amount ?? 100}
                        suffix={effectParameterControl(effect.kind, "amount").suffix}
                        onChange={(value) => updateParam(effect, "amount", Math.max(0, value))}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "radius").labelKey}
                        value={effect.params.radius ?? (effect.kind === "glow" ? 8 : 3)}
                        suffix={effectParameterControl(effect.kind, "radius").suffix}
                        onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                      />
                    </div>
                    <NumberField
                      label={effectParameterControl(effect.kind, "threshold").labelKey}
                      value={effect.params.threshold ?? 55}
                      suffix={effectParameterControl(effect.kind, "threshold").suffix}
                      onChange={(value) => updateParam(effect, "threshold", value)}
                    />
                  </>
                )}
                {effect.kind === "outline" && (
                  <>
                    <EffectColorField clipId={clipId} effect={effect} />
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "width").labelKey}
                        value={effect.params.width ?? 2}
                        suffix={effectParameterControl(effect.kind, "width").suffix}
                        onChange={(value) => updateParam(effect, "width", Math.max(0.25, value))}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "opacity").labelKey}
                        value={effect.params.opacity ?? 100}
                        suffix={effectParameterControl(effect.kind, "opacity").suffix}
                        onChange={(value) => updateParam(effect, "opacity", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "shadow" && (
                  <>
                    <EffectColorField clipId={clipId} effect={effect} />
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "distance").labelKey}
                        value={effect.params.distance ?? 8}
                        suffix={effectParameterControl(effect.kind, "distance").suffix}
                        onChange={(value) => updateParam(effect, "distance", Math.max(0, value))}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "angle").labelKey}
                        value={effect.params.angle ?? 45}
                        suffix={effectParameterControl(effect.kind, "angle").suffix}
                        onChange={(value) => updateParam(effect, "angle", value)}
                      />
                    </div>
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "blur").labelKey}
                        value={effect.params.blur ?? 3}
                        suffix={effectParameterControl(effect.kind, "blur").suffix}
                        onChange={(value) => updateParam(effect, "blur", Math.max(0.25, value))}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "opacity").labelKey}
                        value={effect.params.opacity ?? 60}
                        suffix={effectParameterControl(effect.kind, "opacity").suffix}
                        onChange={(value) => updateParam(effect, "opacity", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "wipe" && (
                  <>
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "progress").labelKey}
                        value={effect.params.progress ?? 50}
                        suffix={effectParameterControl(effect.kind, "progress").suffix}
                        onChange={(value) => updateParam(effect, "progress", Math.max(0, Math.min(100, value)))}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "angle").labelKey}
                        value={effect.params.angle ?? 0}
                        suffix={effectParameterControl(effect.kind, "angle").suffix}
                        onChange={(value) => updateParam(effect, "angle", value)}
                      />
                    </div>
                    <NumberField
                      label={effectParameterControl(effect.kind, "softness").labelKey}
                      value={effect.params.softness ?? 2}
                      suffix={effectParameterControl(effect.kind, "softness").suffix}
                      onChange={(value) => updateParam(effect, "softness", Math.max(0, value))}
                    />
                  </>
                )}
                {effect.kind === "displacement" && (
                  <>
                    <NumberField
                      label={effectParameterControl(effect.kind, "amount").labelKey}
                      value={effect.params.amount ?? 10}
                      suffix={effectParameterControl(effect.kind, "amount").suffix}
                      onChange={(value) => updateParam(effect, "amount", value)}
                    />
                    <div className="field-grid">
                      <NumberField
                        label={effectParameterControl(effect.kind, "mapOffsetX").labelKey}
                        value={effect.params.mapOffsetX ?? 0}
                        suffix={effectParameterControl(effect.kind, "mapOffsetX").suffix}
                        onChange={(value) => updateParam(effect, "mapOffsetX", value)}
                      />
                      <NumberField
                        label={effectParameterControl(effect.kind, "mapOffsetY").labelKey}
                        value={effect.params.mapOffsetY ?? 0}
                        suffix={effectParameterControl(effect.kind, "mapOffsetY").suffix}
                        onChange={(value) => updateParam(effect, "mapOffsetY", value)}
                      />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
