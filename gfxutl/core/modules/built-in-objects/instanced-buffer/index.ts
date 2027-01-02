import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";
import { populateBufferGeometry } from "../buffer/index";

export class InstancedBufferObject extends BuiltInObject {
  static readonly objectKind = "instancedBuffer" as const;
  static createGeometry(spec: GeometrySpec) {
    const geometry = populateBufferGeometry(new THREE.InstancedBufferGeometry(), spec);
    geometry.instanceCount = 1;
    return geometry;
  }
}

export default defineBuiltInObjectModule(InstancedBufferObject, properties);
