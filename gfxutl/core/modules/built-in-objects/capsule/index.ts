import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class CapsuleObject extends BuiltInObject {
  static readonly objectKind = "capsule" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.CapsuleGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(CapsuleObject, properties);
