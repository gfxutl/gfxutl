import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";
import { shapeFrom } from "../shared/shape-path";

export class ShapeObject extends BuiltInObject {
  static readonly objectKind = "shape" as const;
  static createGeometry(spec: GeometrySpec) {
    return new THREE.ShapeGeometry(shapeFrom(spec), spec.args?.[0]);
  }
}

export default defineBuiltInObjectModule(ShapeObject, properties);
