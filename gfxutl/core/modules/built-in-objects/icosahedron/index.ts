import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class IcosahedronObject extends BuiltInObject {
  static readonly objectKind = "icosahedron" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.IcosahedronGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(IcosahedronObject, properties);
