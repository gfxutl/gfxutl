import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class DodecahedronObject extends BuiltInObject {
  static readonly objectKind = "dodecahedron" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.DodecahedronGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(DodecahedronObject, properties);
