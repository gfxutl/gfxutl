import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

export class PlaneObject extends BuiltInObject {
  static readonly objectKind = "plane" as const;
  static createGeometry(spec: GeometrySpec) {
    const [width = 1, height = 1, widthSegments = 32, heightSegments = 18] = spec.args ?? [];
    return new THREE.PlaneGeometry(width, height, widthSegments, heightSegments);
  }
}

export default defineBuiltInObjectModule(PlaneObject, properties);
