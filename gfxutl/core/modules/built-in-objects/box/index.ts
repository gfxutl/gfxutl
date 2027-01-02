import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class BoxObject extends BuiltInObject {
  static readonly objectKind = "box" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.BoxGeometry(...(spec.args ?? []));
  }
}

export default defineBuiltInObjectModule(BoxObject, properties);
