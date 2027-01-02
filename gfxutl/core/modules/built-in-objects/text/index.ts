import properties from "./properties";
import type { GeometrySpec } from "../../../protocol/engine-protocol";
import { createGfxTextGeometry } from "../../../engine/gfx-text-geometry";
import { defineBuiltInObjectModule, BuiltInObject } from "../shared/built-in-object";

/** Extruded vector-glyph text. Kept on the legacy `text` kind for project compatibility. */
export class Text3DObject extends BuiltInObject {
  static readonly objectKind = "text" as const;
  static createGeometry(spec: GeometrySpec) {
    return createGfxTextGeometry(spec);
  }
}

export default defineBuiltInObjectModule(Text3DObject, properties);
