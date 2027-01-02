import type { GeometryKind } from "../../protocol/engine-protocol";
import type { BuiltInObjectModule } from "./shared/built-in-object";

import type { ModuleObjectDefinition } from "../module-types";
import { validateModuleDefinition } from "../module-validation";

type ObjectImporter = () => Promise<BuiltInObjectModule>;

// Keep every import expression explicit: Vite/Rollup emits one independently
// minified production chunk per built-in object instead of folding the catalog
// into the worker entry bundle.
const objectImporters: Record<Exclude<GeometryKind, "module">, ObjectImporter> = {
  box: async () => await import("./box/index"),
  capsule: async () => await import("./capsule/index"),
  circle: async () => await import("./circle/index"),
  cone: async () => await import("./cone/index"),
  cylinder: async () => await import("./cylinder/index"),
  dodecahedron: async () => await import("./dodecahedron/index"),
  icosahedron: async () => await import("./icosahedron/index"),
  instancedBuffer: async () => await import("./instanced-buffer/index"),
  octahedron: async () => await import("./octahedron/index"),
  plane: async () => await import("./plane/index"),
  ring: async () => await import("./ring/index"),
  sphere: async () => await import("./sphere/index"),
  tetrahedron: async () => await import("./tetrahedron/index"),
  torus: async () => await import("./torus/index"),
  torusKnot: async () => await import("./torus-knot/index"),
  lathe: async () => await import("./lathe/index"),
  shape: async () => await import("./shape/index"),
  extrude: async () => await import("./extrude/index"),
  tube: async () => await import("./tube/index"),
  polyhedron: async () => await import("./polyhedron/index"),
  edges: async () => await import("./edges/index"),
  wireframe: async () => await import("./wireframe/index"),
  buffer: async () => await import("./buffer/index"),
  text: async () => await import("./text/index"),
  text2d: async () => await import("./text2d/index"),
};

const objectPromises = new Map<GeometryKind, Promise<ModuleObjectDefinition>>();

/** Each built-in retains its independently loaded ESM chunk. */
export async function loadBuiltInObjectModule(kind: Exclude<GeometryKind, "module">): Promise<ModuleObjectDefinition> {
  let pending = objectPromises.get(kind);
  if (!pending) {
    pending = objectImporters[kind]().then((module) => {
      const definition = validateModuleDefinition(module.default);
      const object = definition.objects?.find((item) => item.id === kind);
      if (!object) throw new Error(`Built-in object module mismatch: ${kind}`);
      return object;
    });
    objectPromises.set(kind, pending);
    void pending.catch(() => objectPromises.delete(kind));
  }
  return await pending;
}
