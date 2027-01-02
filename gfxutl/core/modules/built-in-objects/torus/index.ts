import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class TorusObject extends BuiltInObject {
  static readonly objectKind = "torus" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.TorusGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(TorusObject, properties);
