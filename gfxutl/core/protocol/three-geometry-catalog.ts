import type { GeometryKind, GeometrySpec } from "./engine-protocol";
import { BUILT_IN_OBJECT_PROPERTIES } from "../modules/built-in-objects";
import { applyModulePropertyDefaults } from "../modules/module-properties";

export type ThreeGeometryKind = Exclude<GeometryKind, "module" | "text" | "text2d">;
export const THREE_GEOMETRY_CATALOG = Object.values(BUILT_IN_OBJECT_PROPERTIES)
  .filter((module) => module.id !== "text" && module.id !== "text2d")
  .map((module) => ({ kind: module.id as ThreeGeometryKind, className: module.name }));
export function isThreeGeometryKind(kind: GeometryKind): kind is ThreeGeometryKind {
  return kind !== "module" && kind !== "text" && kind !== "text2d" && Object.hasOwn(BUILT_IN_OBJECT_PROPERTIES, kind);
}
export function threeGeometryClassName(kind: ThreeGeometryKind) {
  return BUILT_IN_OBJECT_PROPERTIES[kind].name;
}
export function defaultThreeGeometry(id: string, kind: ThreeGeometryKind): GeometrySpec {
  return applyModulePropertyDefaults(
    { kind: "object", geometry: { id, kind } as GeometrySpec },
    BUILT_IN_OBJECT_PROPERTIES[kind].properties,
  ).geometry;
}
