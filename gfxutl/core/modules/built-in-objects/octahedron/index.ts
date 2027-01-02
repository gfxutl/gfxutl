import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class OctahedronObject extends BuiltInObject {
  static readonly objectKind = "octahedron" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.OctahedronGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(OctahedronObject, properties);
