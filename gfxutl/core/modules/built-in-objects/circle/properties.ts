import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("circle", "CircleGeometry", {
  argument0: {
    type: "number",
    label: "半径",
    default: 1.25,
    path: ["geometry", "args", 0],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument1: {
    type: "number",
    label: "分割数",
    default: 32,
    path: ["geometry", "args", 1],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument2: {
    type: "number",
    label: "開始角度",
    default: 0,
    path: ["geometry", "args", 2],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument3: {
    type: "number",
    label: "角度範囲",
    default: 6.283185307179586,
    path: ["geometry", "args", 3],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
