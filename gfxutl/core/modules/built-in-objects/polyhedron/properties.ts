import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("polyhedron", "PolyhedronGeometry", {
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
  vertices: {
    type: "json",
    label: "頂点",
    default: [1, 1, 1, -1, -1, 1, -1, 1, -1, 1, -1, -1],
    path: ["geometry", "vertices"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  indices: {
    type: "json",
    label: "インデックス",
    default: [2, 1, 0, 0, 3, 2, 1, 3, 0, 2, 3, 1],
    path: ["geometry", "indices"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
