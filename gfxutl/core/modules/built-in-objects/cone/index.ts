import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class ConeObject extends BuiltInObject {
  static readonly objectKind = "cone" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.ConeGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(ConeObject, properties);
