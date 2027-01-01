import { Slider } from "./ui/slider";
import { Button } from "./ui/button";
import { Input } from "./ui/fields";
import { Combobox, Option } from "@fluentui/react-components";
import { Fragment } from "react";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FontFaceInfo } from "../core/interface";
import { useI18n } from "../core/i18n";
import {
  clampFontVariations,
  defaultFontVariations,
  fontVariationKey,
  type FontVariationAxis,
  type FontVariationSettings,
} from "../core/fonts/font-variation";

const FONT_LOAD_GROUP_SIZE = 6;

type FontPickerProps = {
  fonts: FontFaceInfo[];
  value?: string;
  onChange: (fontId: string) => void;
  onOpen: () => void;
  loadPreview: (fontId: string, variations?: FontVariationSettings) => Promise<string | undefined>;
  variations?: FontVariationSettings;
  loadVariationAxes?: (fontId: string) => Promise<FontVariationAxis[]>;
  onVariationsChange?: (variations: FontVariationSettings) => void;
};

export function FontPicker({
  fonts,
  value = "",
  onChange,
  onOpen,
  loadPreview,
  variations,
  loadVariationAxes,
  onVariationsChange,
}: FontPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedPreviewFamily, setSelectedPreviewFamily] = useState<string>();
  const [previewFamilies, setPreviewFamilies] = useState<Record<string, string>>({});
  const [variationAxes, setVariationAxes] = useState<FontVariationAxis[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const selectedFont = fonts.find((font) => font.postscriptName === value);
  const variationSignature = fontVariationKey(variations);
  const normalizedQuery = query.trim().normalize("NFKC").toLocaleLowerCase();
  const filteredFonts = useMemo(
    () =>
      normalizedQuery
        ? fonts.filter((font) =>
            `${font.family} ${font.style} ${font.postscriptName} ${font.source === "google" ? "Google Fonts" : "local"}`
              .normalize("NFKC")
              .toLocaleLowerCase()
              .includes(normalizedQuery),
          )
        : fonts,
    [fonts, normalizedQuery],
  );
  const showBuiltin = !normalizedQuery || "helvetiker 内蔵 builtin".includes(normalizedQuery);
  const fontGroups = useMemo(
    () =>
      Array.from({ length: Math.ceil(filteredFonts.length / FONT_LOAD_GROUP_SIZE) }, (_, index) =>
        filteredFonts.slice(index * FONT_LOAD_GROUP_SIZE, (index + 1) * FONT_LOAD_GROUP_SIZE),
      ),
    [filteredFonts],
  );

  useEffect(() => {
    let cancelled = false;
    setSelectedPreviewFamily(undefined);
    if (selectedFont)
      void loadPreview(selectedFont.postscriptName, variations).then((family) => {
        if (!cancelled) setSelectedPreviewFamily(family);
      });
    return () => {
      cancelled = true;
    };
  }, [loadPreview, selectedFont, variationSignature]);

  useEffect(() => {
    let cancelled = false;
    setVariationAxes([]);
    if (value && loadVariationAxes)
      void loadVariationAxes(value).then((axes) => {
        if (!cancelled) setVariationAxes(axes);
      });
    return () => {
      cancelled = true;
    };
  }, [loadVariationAxes, value]);

  useEffect(() => setPreviewFamilies({}), [fonts]);

  useEffect(() => {
    const list = listRef.current;
    if (!open || !list) return;
    let cancelled = false;
    const loadGroup = (index: number) => {
      const group = fontGroups[index];
      if (!group) return;
      void Promise.all(
        group.map(async (font) => [font.postscriptName, await loadPreview(font.postscriptName)] as const),
      ).then((entries) => {
        if (cancelled) return;
        const loaded = Object.fromEntries(
          entries.filter((entry): entry is readonly [string, string] => Boolean(entry[1])),
        );
        setPreviewFamilies((current) => ({ ...current, ...loaded }));
      });
    };
    const markers = list.querySelectorAll<HTMLElement>(".font-load-marker");
    if (!("IntersectionObserver" in window)) {
      markers.forEach((marker) => loadGroup(Number(marker.dataset.fontGroup)));
      return () => {
        cancelled = true;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          observer.unobserve(entry.target);
          loadGroup(Number((entry.target as HTMLElement).dataset.fontGroup));
        });
      },
      { root: list, rootMargin: "150px 0px" },
    );
    markers.forEach((marker) => observer.observe(marker));
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [fontGroups, loadPreview, open]);

  const choose = (fontId: string) => {
    setOpen(false);
    onChange(fontId);
  };

  return (
    <div className="select-field font-picker-field">
      <span>{t("フォント")}</span>
      <div className="font-picker">
        <Combobox
          size="small"
          className="font-picker-trigger"
          aria-label={t("フォント")}
          placeholder={t("フォント名を検索")}
          open={open}
          value={open ? query : selectedFont ? `${selectedFont.family} ${selectedFont.style}` : t("Helvetiker（内蔵）")}
          selectedOptions={[value]}
          input={{ style: !open && selectedPreviewFamily ? { fontFamily: selectedPreviewFamily } : undefined }}
          listbox={{ ref: listRef, className: "font-picker-options", "aria-label": t("フォント一覧") }}
          onChange={(event) => setQuery(event.target.value)}
          onOpenChange={(_, data) => {
            if (data.open && !open) {
              setQuery("");
              onOpen();
            }
            setOpen(data.open);
          }}
          onOptionSelect={(_, data) => choose(data.optionValue ?? "")}
        >
          {showBuiltin && (
            <Option value="" text={t("Helvetiker（内蔵）")}>
              Helvetiker <small>{t("内蔵")}</small>
            </Option>
          )}
          {fontGroups.map((group, groupIndex) => (
            <Fragment key={group[0].postscriptName}>
              <span className="font-load-marker" data-font-group={groupIndex} aria-hidden="true" />
              {group.map((font) => {
                const previewFamily = previewFamilies[font.postscriptName];
                return (
                  <Option
                    key={font.postscriptName}
                    value={font.postscriptName}
                    text={`${font.family} ${font.style}`}
                    data-font-id={font.postscriptName}
                    data-font-loaded={previewFamily ? "true" : "false"}
                  >
                    <span style={previewFamily ? { fontFamily: previewFamily } : undefined}>{font.family}</span>
                    <small>{font.source === "google" ? "Google Fonts" : font.style}</small>
                  </Option>
                );
              })}
            </Fragment>
          ))}
          {!showBuiltin && filteredFonts.length === 0 && (
            <div className="font-picker-empty">{t("該当するフォントがありません")}</div>
          )}
        </Combobox>
        {variationAxes.length > 0 && onVariationsChange && (
          <div className="font-variation-controls">
            <div className="font-variation-heading">
              <span>{t("Variable Font")}</span>
              <Button
                variant="ghost"
                type="button"
                onClick={() => onVariationsChange(defaultFontVariations(variationAxes))}
              >
                {t("リセット")}
              </Button>
            </div>
            {variationAxes.map((axis) => {
              const values = clampFontVariations(variations, variationAxes);
              const coordinate = values[axis.tag];
              const step = variationStep(axis);
              const change = (next: number) =>
                onVariationsChange({ ...values, [axis.tag]: Math.max(axis.minValue, Math.min(axis.maxValue, next)) });
              return (
                <label className="font-variation-axis" key={axis.tag} title={axis.name}>
                  <span>{axis.tag}</span>
                  <Slider
                    className="ui-slider"
                    min={axis.minValue}
                    max={axis.maxValue}
                    step={step}
                    value={coordinate}
                    onChange={(event) => change(Number(event.target.value))}
                  />
                  <Input
                    type="number"
                    min={axis.minValue}
                    max={axis.maxValue}
                    step={step}
                    value={coordinate}
                    onChange={(event) => change(Number(event.target.value))}
                  />
                </label>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function variationStep(axis: FontVariationAxis) {
  const range = Math.max(0.0001, axis.maxValue - axis.minValue);
  return Math.max(0.01, 10 ** Math.floor(Math.log10(range / 100)));
}
