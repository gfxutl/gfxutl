import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("shape", "ShapeGeometry", {
  argument0: {
    type: "number",
    label: "曲線分割",
    default: 12,
    path: ["geometry", "args", 0],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  points2D: {
    type: "points2d",
    label: "パス",
    default: [
      [-1.5, -1],
      [1.5, -1],
      [1.5, 1],
      [-1.5, 1],
    ],
    path: ["geometry", "points2D"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
