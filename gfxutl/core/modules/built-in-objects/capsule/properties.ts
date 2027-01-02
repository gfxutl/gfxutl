import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("capsule", "CapsuleGeometry", {
  argument0: {
    type: "number",
    label: "半径",
    default: 0.7,
    path: ["geometry", "args", 0],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument1: {
    type: "number",
    label: "長さ",
    default: 1.4,
    path: ["geometry", "args", 1],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument2: {
    type: "number",
    label: "キャップ分割",
    default: 8,
    path: ["geometry", "args", 2],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument3: {
    type: "number",
    label: "径分割",
    default: 16,
    path: ["geometry", "args", 3],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
