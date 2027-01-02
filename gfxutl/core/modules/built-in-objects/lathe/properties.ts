import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("lathe", "LatheGeometry", {
  argument0: {
    type: "number",
    label: "分割数",
    default: 32,
    path: ["geometry", "args", 0],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument1: {
    type: "number",
    label: "開始角度",
    default: 0,
    path: ["geometry", "args", 1],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument2: {
    type: "number",
    label: "角度範囲",
    default: 6.283185307179586,
    path: ["geometry", "args", 2],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  points2D: {
    type: "points2d",
    label: "パス",
    default: [
      [0.25, -1.3],
      [0.85, -1],
      [0.6, -0.2],
      [0.9, 0.65],
      [0.3, 1.3],
    ],
    path: ["geometry", "points2D"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
