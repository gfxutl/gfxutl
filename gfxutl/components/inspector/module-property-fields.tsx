import {
  TextBold16Regular,
  TextItalic16Regular,
  TextUnderline16Regular,
  TextAlignLeft16Regular,
  TextAlignCenter16Regular,
  TextAlignRight16Regular,
} from "@fluentui/react-icons";
import { Fragment, useEffect, useState, type ComponentProps } from "react";
import type { MediaAsset } from "../../core/domain/editor-types";
import {
  propertyAt,
  readModuleProperty,
  normalizeModuleProperty,
  type ModuleProperties,
  type ModuleProperty,
  type ModulePropertyValue,
} from "../../core/modules/module-properties";
import { useI18n } from "../../core/i18n";
import { Button } from "../ui/button";
import { Checkbox, Input, Select, Textarea } from "../ui/fields";
import { Slider } from "../ui/slider";
import { ColorPickerField } from "../ui/color-picker-field";
import { FontPicker } from "../font-picker";
import { NumberField, ShapePathEditor } from "./fields";

const propertyIcons = {
  bold: TextBold16Regular,
  italic: TextItalic16Regular,
  underline: TextUnderline16Regular,
  TextAlignLeft16Regular,
  TextAlignCenter16Regular,
  TextAlignRight16Regular,
};

export function ModulePropertyFields({
  properties,
  data,
  onChange,
  assets = [],
  font,
}: {
  properties: ModuleProperties;
  data: unknown;
  onChange(key: string, value: ModulePropertyValue): void;
  assets?: MediaAsset[];
  font?: ComponentProps<typeof FontPicker>;
}) {
  const { t } = useI18n();
  const groups = new Map<string, Array<[string, ModuleProperty]>>();
  for (const [key, property] of Object.entries(properties)) {
    if (property.visibleWhen?.some((condition) => propertyAt(data, condition.path) !== condition.equals)) continue;
    const group = property.group ?? "";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push([key, property]);
  }
  return (
    <>
      {[...groups].map(([group, fields]) => {
        const buttons = fields.every(([, property]) => property.control === "button");
        return (
          <div key={group} className={buttons ? "text-formatting-row" : "module-property-group"}>
            {group && <div className="text-decoration-title">{t(group)}</div>}
            <div
              className={buttons ? "module-property-buttons" : "module-property-fields"}
              role={buttons ? "group" : undefined}
              aria-label={buttons ? t(group) : undefined}
            >
              {fields.map(([key, property]) => (
                <Fragment key={key}>
                  <PropertyField
                    property={property}
                    value={readModuleProperty(data, property)}
                    assets={assets}
                    font={font}
                    onChange={(value) => onChange(key, value)}
                  />
                </Fragment>
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}
function PropertyField({
  property,
  value,
  onChange,
  assets,
  font,
}: {
  property: ModuleProperty;
  value: ModulePropertyValue;
  onChange(value: ModulePropertyValue): void;
  assets: MediaAsset[];
  font?: ComponentProps<typeof FontPicker>;
}) {
  const { t } = useI18n();
  const label = t(property.label);
  const ariaLabel = t(property.ariaLabel ?? property.label);
  if (property.type === "number") {
    const update = (value: number) => {
      if (!Number.isFinite(value)) return;
      if (property.integer) value = Math.floor(value);
      onChange(Math.max(property.min ?? -Infinity, Math.min(property.max ?? Infinity, value)));
    };
    if (property.control === "slider")
      return (
        <label className="range-field">
          <span>{label}</span>
          <Slider
            aria-label={ariaLabel}
            value={Number(value)}
            min={property.min}
            max={property.max}
            step={property.step}
            onChange={(event) => update(Number(event.target.value))}
          />
          <output>
            {Number(value)}
            {property.suffix}
          </output>
        </label>
      );
    return (
      <NumberField
        label={property.label}
        value={Number(value)}
        minimum={property.min}
        maximum={property.max}
        step={property.step}
        suffix={property.suffix}
        onChange={update}
      />
    );
  }
  if (property.type === "boolean") {
    const checked = value === (property.trueValue ?? true);
    const Icon =
      property.icon && property.icon in propertyIcons
        ? propertyIcons[property.icon as keyof typeof propertyIcons]
        : undefined;
    const toggle = () => onChange(checked ? (property.falseValue ?? false) : (property.trueValue ?? true));
    if (property.control === "button")
      return (
        <Button
          size="icon"
          variant="ghost"
          className={checked ? "active" : ""}
          aria-label={ariaLabel}
          title={label}
          aria-pressed={checked}
          onClick={toggle}
        >
          {Icon ? <Icon /> : label}
        </Button>
      );
    return (
      <label className="checkbox-field">
        <Checkbox checked={checked} onChange={toggle} /> {label}
      </label>
    );
  }
  if (property.type === "color")
    return (
      <ColorPickerField
        className="color-field"
        label={label}
        aria-label={ariaLabel}
        value={`#${Number(value).toString(16).padStart(6, "0")}`}
        onChange={(hex) => onChange(Number.parseInt(hex.slice(1), 16))}
      />
    );
  if (property.type === "points2d")
    return <ShapePathEditor points={value as Array<[number, number]>} onChange={onChange} />;
  if (property.type === "json") return <JsonPropertyField property={property} value={value} onChange={onChange} />;
  if (property.type === "font" && font) return <FontPicker {...font} />;
  if (property.type === "select" || property.type === "asset") {
    const options =
      property.type === "asset"
        ? [
            { value: "", label: t("なし") },
            ...assets
              .filter((asset) => asset.kind === "image")
              .map((asset) => ({ value: asset.id, label: asset.name })),
          ]
        : (property.options ?? []);
    if (property.control === "button")
      return (
        <>
          {options.map((option) => (
            <Button
              key={String(option.value)}
              size="icon"
              variant="ghost"
              aria-label={t(option.label)}
              title={t(option.label)}
              aria-pressed={value === option.value}
              className={value === option.value ? "active" : ""}
              onClick={() => onChange(option.value)}
            >
              {t(option.label)}
            </Button>
          ))}
        </>
      );
    return (
      <label className="select-field">
        <span>{label}</span>
        <Select
          aria-label={ariaLabel}
          value={String(value)}
          onChange={(event) => {
            const option = options.find((option) => String(option.value) === event.target.value);
            if (option) onChange(option.value);
          }}
        >
          {options.map((option) => (
            <option key={String(option.value)} value={String(option.value)}>
              {t(option.label)}
            </option>
          ))}
        </Select>
      </label>
    );
  }
  return (
    <label className="text-editor-field">
      <span>{label}</span>
      {property.multiline ? (
        <Textarea aria-label={ariaLabel} value={String(value)} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <Input aria-label={ariaLabel} value={String(value)} onChange={(event) => onChange(event.target.value)} />
      )}
    </label>
  );
}
function JsonPropertyField({
  property,
  value,
  onChange,
}: {
  property: ModuleProperty;
  value: ModulePropertyValue;
  onChange(value: ModulePropertyValue): void;
}) {
  const { t } = useI18n();
  const serialized = JSON.stringify(value, null, 2);
  const [draft, setDraft] = useState(serialized);
  const [error, setError] = useState("");
  useEffect(() => {
    setDraft(serialized);
    setError("");
  }, [serialized]);
  return (
    <label className="text-editor-field">
      <span>{t(property.label)}</span>
      <Textarea
        aria-label={t(property.ariaLabel ?? property.label)}
        aria-invalid={Boolean(error)}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          try {
            const parsed = normalizeModuleProperty(property, JSON.parse(event.target.value));
            setError("");
            onChange(parsed);
          } catch {
            setError(t("JSONの形式が正しくありません"));
          }
        }}
      />
      {error && <small role="alert">{error}</small>}
    </label>
  );
}
