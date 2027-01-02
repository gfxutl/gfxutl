import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("edges", "EdgesGeometry", {
  argument0: {
    type: "number",
    label: "しきい値",
    default: 1,
    path: ["geometry", "args", 0],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  source: {
    type: "json",
    label: "元の形状",
    default: { kind: "box", args: [2, 2, 0.5] },
    path: ["geometry", "source"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
