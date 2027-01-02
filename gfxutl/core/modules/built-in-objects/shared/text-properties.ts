import { MAX_TEXT_LETTER_SPACING, MIN_TEXT_LETTER_SPACING } from "../../../domain/text-spacing";
import type { ModuleProperties } from "../../module-properties";

export function textProperties(twoDimensional: boolean): ModuleProperties {
  const fields: ModuleProperties = {
    text: {
      type: "string",
      label: "内容",
      ariaLabel: "テキスト内容",
      default: "Text",
      path: ["text"],
      multiline: true,
      nameFromText: true,
    },
    font: { type: "font", label: "フォント", default: "", path: ["fontId"] },
    fontFamily: {
      type: "string",
      label: "フォントファミリー",
      default: twoDimensional ? "sans-serif" : "Helvetiker",
      path: ["fontFamily"],
    },
    letterSpacing: {
      type: "number",
      label: "文字間隔",
      default: 0,
      min: MIN_TEXT_LETTER_SPACING,
      max: MAX_TEXT_LETTER_SPACING,
      step: 1,
      suffix: "%",
      control: "slider",
      path: ["letterSpacing"],
    },
    fontSize: { type: "number", label: "サイズ", default: 1.2, min: 0.01, path: ["fontSize"] },
    ...(twoDimensional
      ? ({
          textBold: {
            type: "boolean",
            label: "太字",
            icon: "bold",
            default: false,
            control: "button",
            path: ["textBold"],
            group: "文字装飾",
          },
          textItalic: {
            type: "boolean",
            label: "斜体",
            icon: "italic",
            default: false,
            control: "button",
            path: ["textItalic"],
            group: "文字装飾",
          },
          textUnderline: {
            type: "boolean",
            label: "下線",
            icon: "underline",
            default: false,
            control: "button",
            path: ["textUnderline"],
            group: "文字装飾",
          },
          textAlign: {
            type: "select",
            label: "行揃え",
            default: "center",
            control: "button",
            path: ["textAlign"],
            group: "行揃え",
            options: [
              { value: "left", label: "左揃え" },
              { value: "center", label: "中央揃え" },
              { value: "right", label: "右揃え" },
            ],
          },
        } as ModuleProperties)
      : { textDepth: { type: "number", label: "奥行き", default: 0.12, min: 0, path: ["textDepth"] } }),
    textColor: { type: "color", label: "色", ariaLabel: "テキスト色", default: 0x202020, path: ["textColor"] },
    textOutlineWidth: {
      type: "number",
      label: "太さ",
      default: twoDimensional ? 0 : 0.02,
      min: 0,
      step: twoDimensional ? 0.5 : 0.01,
      suffix: twoDimensional ? "px" : "",
      path: ["textOutlineWidth"],
      group: "枠線",
    },
    textOutlineColor: {
      type: "color",
      label: "色",
      ariaLabel: "枠線色",
      default: 0xffffff,
      path: ["textOutlineColor"],
      group: "枠線",
    },
  };
  return Object.fromEntries(
    Object.entries(fields).map(([key, property]) => [
      key,
      { group: "テキスト", ...property, visibleWhen: [{ path: ["kind"], equals: "title" }] },
    ]),
  );
}
