import { defineObjectProperties } from "../shared/object-properties";
import { textProperties } from "../shared/text-properties";

export default defineObjectProperties("text", "Text3DObject", {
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
  depth: {
    type: "number",
    label: "奥行き",
    default: 0.12,
    path: ["geometry", "depth"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  ...textProperties(false),
});
