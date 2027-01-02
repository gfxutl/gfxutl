import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class SphereObject extends BuiltInObject {
  static readonly objectKind = "sphere" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.SphereGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(SphereObject, properties);
