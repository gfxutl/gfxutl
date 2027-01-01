import type { MediaAsset, TimelineClip } from "./editor-types";

export function clipHasAudio(clip: TimelineClip, assets: readonly MediaAsset[]) {
  if (!clip.assetId) return false;
  const asset = assets.find((item) => item.id === clip.assetId);
  return asset?.kind === "audio" || asset?.hasAudio === true;
}
