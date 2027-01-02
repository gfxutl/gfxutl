import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class TorusKnotObject extends BuiltInObject {
  static readonly objectKind = "torusKnot" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.TorusKnotGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(TorusKnotObject, properties);
