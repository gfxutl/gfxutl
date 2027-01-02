import { defineObjectProperties } from "../shared/object-properties";
import { textProperties } from "../shared/text-properties";

export default defineObjectProperties("text2d", "Text2DObject", {
  geometryText: {
    type: "string",
    label: "内容",
    default: "Text",
    path: ["geometry", "text"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  size: {
    type: "number",
    label: "サイズ",
    default: 1.2,
    path: ["geometry", "size"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  geometryFontFamily: {
    type: "string",
    label: "フォントファミリー",
    default: "sans-serif",
    path: ["geometry", "fontFamily"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  ...textProperties(true),
});
