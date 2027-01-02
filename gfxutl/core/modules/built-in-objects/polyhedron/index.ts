import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class PolyhedronObject extends BuiltInObject {
  static readonly objectKind = "polyhedron" as const;
  static createGeometry(spec: GeometrySpec) {
    const [radius = 1, detail = 0] = spec.args ?? [];
    return new THREE.PolyhedronGeometry(spec.vertices ?? [], spec.indices ?? [], radius, detail);
  }
}

export default defineBuiltInObjectModule(PolyhedronObject, properties);
