import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class CircleObject extends BuiltInObject {
  static readonly objectKind = "circle" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.CircleGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(CircleObject, properties);
