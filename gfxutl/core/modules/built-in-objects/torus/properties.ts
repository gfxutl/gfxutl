import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("torus", "TorusGeometry", {
  argument0: {
    type: "number",
    label: "半径",
    default: 1,
    path: ["geometry", "args", 0],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument1: {
    type: "number",
    label: "管半径",
    default: 0.32,
    path: ["geometry", "args", 1],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument2: {
    type: "number",
    label: "径分割",
    default: 16,
    path: ["geometry", "args", 2],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  argument3: {
    type: "number",
    label: "管分割",
    default: 48,
    path: ["geometry", "args", 3],
    integer: true,
    min: 1,
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
