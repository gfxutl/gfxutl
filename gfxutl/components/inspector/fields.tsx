import { Input, Select, Textarea } from "../ui/fields";

import { Button } from "../ui/button";

import { useEffect, useState } from "react";

import type { MediaAsset } from "../../core/interface";

import { useI18n } from "../../core/i18n";

export function ShapePathEditor({
  points,
  onChange,
}: {
  points: Array<[number, number]>;
  onChange: (points: Array<[number, number]>) => void;
}) {
  const { t } = useI18n();
  const serialize = (value: Array<[number, number]>) => value.map(([x, y]) => `${x}, ${y}`).join("\n");
  const [draft, setDraft] = useState(() => serialize(points));
  useEffect(() => setDraft(serialize(points)), [points]);
  const commit = (value: string) => {
    setDraft(value);
    const parsed = value
      .split(/\n|;/)
      .map((line) => line.split(",").map(Number))
      .filter((pair) => pair.length === 2 && pair.every(Number.isFinite)) as Array<[number, number]>;
    if (parsed.length >= 3) onChange(parsed);
  };
  const preset = (kind: "rectangle" | "ellipse" | "star") => {
    const next: Array<[number, number]> =
      kind === "rectangle"
        ? [
            [-1.5, -1],
            [1.5, -1],
            [1.5, 1],
            [-1.5, 1],
          ]
        : kind === "ellipse"
          ? Array.from({ length: 32 }, (_, index) => {
              const angle = (index / 32) * Math.PI * 2;
              return [Math.cos(angle) * 1.5, Math.sin(angle)] as [number, number];
            })
          : Array.from({ length: 10 }, (_, index) => {
              const angle = (index / 10) * Math.PI * 2 - Math.PI / 2;
              const radius = index % 2 ? 0.65 : 1.5;
              return [Math.cos(angle) * radius, Math.sin(angle) * radius] as [number, number];
            });
    setDraft(serialize(next));
    onChange(next);
  };
  return (
    <div className="shape-path-editor">
      <div className="text-decoration-title">
        {t("パス")} <small>{points.length} points</small>
      </div>
      <div className="shape-presets">
        <Button variant="ghost" onClick={() => preset("rectangle")}>
          {t("矩形")}
        </Button>
        <Button variant="ghost" onClick={() => preset("ellipse")}>
          {t("楕円")}
        </Button>
        <Button variant="ghost" onClick={() => preset("star")}>
          {t("星")}
        </Button>
      </div>
      <Textarea
        aria-label={t("シェイプパス")}
        value={draft}
        onChange={(event) => commit(event.target.value)}
        spellCheck={false}
      />
      <small>{t("1行に X, Y。3点以上で閉じたパスになります。")}</small>
    </div>
  );
}

export function NumberField({
  label,
  value,
  suffix = "",
  minimum,
  maximum,
  step,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  suffix?: string;
  minimum?: number;
  maximum?: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="number-field">
      <span>{t(label)}</span>
      <Input
        type="number"
        value={value}
        min={minimum}
        max={maximum}
        step={step}
        disabled={disabled}
        contentAfter={suffix ? <small>{suffix}</small> : undefined}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

export function TextureField({
  label,
  assets,
  value,
  onChange,
}: {
  label: string;
  assets: MediaAsset[];
  value?: string;
  onChange: (value?: string) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="select-field">
      <span>{t(label)}</span>
      <Select value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)}>
        <option value="">{t("なし")}</option>
        {assets
          .filter((asset) => asset.kind === "image")
          .map((asset) => (
            <option value={asset.id} key={asset.id}>
              {asset.name}
            </option>
          ))}
      </Select>
    </label>
  );
}
