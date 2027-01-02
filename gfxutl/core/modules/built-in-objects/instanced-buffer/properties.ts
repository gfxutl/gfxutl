import { defineObjectProperties } from "../shared/object-properties";

export default defineObjectProperties("instancedBuffer", "InstancedBufferGeometry", {
  vertices: {
    type: "json",
    label: "頂点",
    default: [-1.2, -1, 0, 1.2, -1, 0, 0, 1.2, 0],
    path: ["geometry", "vertices"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  indices: {
    type: "json",
    label: "インデックス",
    default: [0, 1, 2],
    path: ["geometry", "indices"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  normals: {
    type: "json",
    label: "法線",
    default: [],
    path: ["geometry", "normals"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  uvs: {
    type: "json",
    label: "UV",
    default: [],
    path: ["geometry", "uvs"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
  colors: {
    type: "json",
    label: "頂点色",
    default: [],
    path: ["geometry", "colors"],
    group: "ジオメトリ",
    visibleWhen: [{ path: ["kind"], equals: "object" }],
  },
});
