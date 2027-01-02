import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("plane", "PlaneGeometry", {
  argument0: {
    type: "number",
    label: "幅",
    default: 2.5,
    path: ["geometry", "args", 0],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument1: {
    type: "number",
    label: "高さ",
    default: 2.5,
    path: ["geometry", "args", 1],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument2: {
    type: "number",
    label: "幅分割",
    default: 1,
    path: ["geometry", "args", 2],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument3: {
    type: "number",
    label: "高さ分割",
    default: 1,
    path: ["geometry", "args", 3],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
