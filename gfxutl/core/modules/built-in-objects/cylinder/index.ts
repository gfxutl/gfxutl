import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class CylinderObject extends BuiltInObject {
  static readonly objectKind = "cylinder" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.CylinderGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(CylinderObject, properties);
