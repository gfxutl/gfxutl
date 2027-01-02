import properties from "./properties";
import * as THREE from "three/webgpu";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { defineBuiltInObjectModule, BuiltInObject, type GeometryResolver } from "../shared/built-in-object";

export class EdgesObject extends BuiltInObject {
  static readonly objectKind = "edges" as const;
  static async createGeometry(spec: GeometrySpec, resolveGeometry: GeometryResolver) {
    const source = await resolveGeometry({ id: `${spec.id}:source`, kind: "box", ...spec.source });
    const geometry = new THREE.EdgesGeometry(source, spec.args?.[0]);
    source.dispose();
    return geometry;
  }
}

export default defineBuiltInObjectModule(EdgesObject, properties);
