import { Button } from "./ui/button";
import {
  TextAlignCenter16Regular,
  TextAlignLeft16Regular,
  TextAlignRight16Regular,
  TextBold16Regular,
  TextItalic16Regular,
  TextUnderline16Regular,
} from "@fluentui/react-icons";
import type { TimelineClip } from "../core/domain/editor-types";
import { useI18n } from "../core/i18n";

export function Text2DFormatting({
  clip,
  onChange,
}: {
  clip: TimelineClip;
  onChange: (patch: Partial<TimelineClip>) => void;
}) {
  const { t } = useI18n();
  const styles = [
    ["textBold", "太字", TextBold16Regular],
    ["textItalic", "斜体", TextItalic16Regular],
    ["textUnderline", "下線", TextUnderline16Regular],
  ] as const;
  const alignments = [
    ["left", "左揃え", TextAlignLeft16Regular],
    ["center", "中央揃え", TextAlignCenter16Regular],
    ["right", "右揃え", TextAlignRight16Regular],
  ] as const;
  return (
    <>
      <div className="text-formatting-row">
        <span>{t("文字装飾")}</span>
        <div role="group" aria-label={t("文字装飾")}>
          {styles.map(([property, label, Icon]) => (
            <Button
              key={property}
              size="icon"
              variant="ghost"
              className={clip[property] ? "active" : ""}
              aria-label={t(label)}
              title={t(label)}
              aria-pressed={clip[property] ?? false}
              onClick={() => onChange({ [property]: !clip[property] })}
            >
              <Icon />
            </Button>
          ))}
        </div>
      </div>
      <div className="text-formatting-row">
        <span>{t("行揃え")}</span>
        <div role="group" aria-label={t("行揃え")}>
          {alignments.map(([alignment, label, Icon]) => (
            <Button
              key={alignment}
              size="icon"
              variant="ghost"
              className={(clip.textAlign ?? "center") === alignment ? "active" : ""}
              aria-label={t(label)}
              title={t(label)}
              aria-pressed={(clip.textAlign ?? "center") === alignment}
              onClick={() => onChange({ textAlign: alignment })}
            >
              <Icon />
            </Button>
          ))}
        </div>
      </div>
    </>
  );
}
