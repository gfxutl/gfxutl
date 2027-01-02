import {
  applyModulePropertyDefaults,
  numericPropertyParameters,
  modulePropertyValues,
} from "../modules/module-properties";
import * as TSL from "three/tsl";
import type { ModuleRegistry } from "./module-registry";
import { moduleParameterValues } from "../modules/module-validation";
import * as THREE from "../rendering/three-library";
import type { GeometrySpec } from "../protocol/engine-protocol";
import type { FontVariationSettings } from "../fonts/font-variation";
import { fontVariationCss, fontVariationWeight } from "../fonts/font-variation";
import { registerGfxTextFont, registerGfxTextFontVariation, releaseGfxTextFonts } from "./gfx-text-geometry";
import { loadBuiltInObjectModule } from "../modules/built-in-objects/loader";

export { GFX_TEXT_ATTRIBUTES, GfxTextGeometry, getGfxTextFontCacheInfo } from "./gfx-text-geometry";

const localFontBuffers = new Map<string, ArrayBuffer>();
const localFontFaces = new Map<string, FontFace>();

function installFontFace(fontId: string, face: FontFace) {
  const fonts = (globalThis as typeof globalThis & { fonts?: FontFaceSet }).fonts;
  const previous = localFontFaces.get(fontId);
  if (previous) fonts?.delete(previous);
  fonts?.add(face);
  localFontFaces.set(fontId, face);
}

export async function registerLocalFont(fontId: string, buffer: ArrayBuffer) {
  localFontBuffers.set(fontId, buffer);
  await registerGfxTextFont(fontId, buffer);
  if (typeof FontFace !== "undefined") {
    const family = `GfxUtl Canvas ${fontId}`;
    const face = await new FontFace(family, buffer).load();
    installFontFace(fontId, face);
  }
}

export async function registerLocalFontVariation(
  fontId: string,
  sourceFontId: string,
  variations: FontVariationSettings,
) {
  const buffer = localFontBuffers.get(sourceFontId);
  if (!buffer) throw new Error(`Source font is not registered: ${sourceFontId}`);
  registerGfxTextFontVariation(fontId, sourceFontId, variations);
  if (typeof FontFace !== "undefined") {
    const family = `GfxUtl Canvas ${fontId}`;
    const variationSettings = fontVariationCss(variations);
    const weight = fontVariationWeight(variations);
    const face = await new FontFace(family, buffer, {
      ...(variationSettings ? { variationSettings } : {}),
      ...(weight === undefined ? {} : { weight: String(weight) }),
    }).load();
    installFontFace(fontId, face);
  }
}

export function releaseLocalFonts(fontIds?: string[]) {
  const fonts = (globalThis as typeof globalThis & { fonts?: FontFaceSet }).fonts;
  for (const id of fontIds ?? [...localFontFaces.keys(), ...localFontBuffers.keys()]) {
    const face = localFontFaces.get(id);
    if (face) fonts?.delete(face);
    localFontFaces.delete(id);
    localFontBuffers.delete(id);
  }
  releaseGfxTextFonts(fontIds);
}

/** Dynamically imports the matching object ESM and creates its geometry. */
export async function createGeometry(spec: GeometrySpec, registry?: ModuleRegistry): Promise<THREE.BufferGeometry> {
  const definition =
    spec.kind === "module" ? registry?.object(spec.module!)?.definition : await loadBuiltInObjectModule(spec.kind);
  if (!definition) throw new Error(`Object module is unavailable: ${spec.module?.moduleId}`);
  const normalized =
    spec.kind === "module"
      ? {
          ...spec,
          params: moduleParameterValues(numericPropertyParameters(definition), spec.params),
          values: modulePropertyValues(definition, spec.values),
        }
      : applyModulePropertyDefaults({ kind: "object", geometry: spec }, definition.properties ?? {}).geometry;
  return await definition.createGeometry(normalized, (source) => createGeometry(source, registry), {
    three: THREE,
    tsl: TSL,
  });
}
