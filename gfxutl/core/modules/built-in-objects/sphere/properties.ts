import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("sphere", "SphereGeometry", {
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
    label: "幅分割",
    default: 32,
    path: ["geometry", "args", 1],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument2: {
    type: "number",
    label: "高さ分割",
    default: 20,
    path: ["geometry", "args", 2],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
