import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class TetrahedronObject extends BuiltInObject {
  static readonly objectKind = "tetrahedron" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.TetrahedronGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(TetrahedronObject, properties);
