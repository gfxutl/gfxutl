import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class RingObject extends BuiltInObject {
  static readonly objectKind = "ring" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.RingGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(RingObject, properties);
