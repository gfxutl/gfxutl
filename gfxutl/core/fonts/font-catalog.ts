import type { FontFaceInfo, TimelineClip } from "../domain/editor-types";

import { fontVariationKey } from "./font-variation";

export function mergeFontCatalog(current: FontFaceInfo[], incoming: FontFaceInfo[], source: "local" | "google") {
  const retained = current.filter((font) => (source === "local" ? font.source === "google" : font.source !== "google"));
  return combineFontCatalog(retained, incoming);
}

export function combineFontCatalog(...catalogs: FontFaceInfo[][]) {
  return [...new Map(catalogs.flat().map((font) => [font.postscriptName, font])).values()].sort(
    (left, right) => left.family.localeCompare(right.family) || left.style.localeCompare(right.style),
  );
}

export function timelineFontId(clip: Pick<TimelineClip, "id" | "fontId" | "fontVariations">) {
  if (!clip.fontId) return undefined;
  return fontVariationKey(clip.fontVariations) ? `${clip.fontId}#timeline:${clip.id}` : clip.fontId;
}
