import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("dodecahedron", "DodecahedronGeometry", {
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
    label: "詳細度",
    default: 0,
    path: ["geometry", "args", 1],
    integer: true,
    min: 0,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
