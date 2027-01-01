import type { TimelineClip } from "./editor-types";

export function applySceneClipEffects(clip: TimelineClip) {
  let positionX = (clip.positionX ?? 0) / 100;
  let positionY = -(clip.positionY ?? 0) / 100;
  let scaleX = (((clip.scale ?? 100) / 100) * (clip.scaleX ?? 100)) / 100;
  let scaleY = (((clip.scale ?? 100) / 100) * (clip.scaleY ?? 100)) / 100;
  let rotation = -((clip.rotation ?? 0) * Math.PI) / 180;
  let opacity = (clip.opacity ?? 100) / 100;
  const base =
    clip.kind === "title" ? (clip.textColor ?? 0x202020) : (clip.material?.color ?? clip.textColor ?? 0x3d73a0);
  let rgb = [((base >> 16) & 255) / 255, ((base >> 8) & 255) / 255, (base & 255) / 255];
  for (const effect of clip.effects ?? []) {
    if (!effect.enabled) continue;
    if (effect.kind === "transform") {
      const x = (effect.params.x ?? 0) / 100;
      const y = -(effect.params.y ?? 0) / 100;
      positionX += (Math.cos(rotation) * x - Math.sin(rotation) * y) * scaleX;
      positionY += (Math.sin(rotation) * x + Math.cos(rotation) * y) * scaleY;
      const scale = (effect.params.scale ?? 100) / 100;
      scaleX *= scale;
      scaleY *= scale;
      rotation -= ((effect.params.rotation ?? 0) * Math.PI) / 180;
    } else if (effect.kind === "brightness")
      rgb = rgb.map((value) => value * Math.max(0, 1 + (effect.params.amount ?? 0) / 100));
    else if (effect.kind === "tint")
      rgb = rgb.map(
        (value, index) => (value * ([effect.params.red, effect.params.green, effect.params.blue][index] ?? 100)) / 100,
      );
    else if (effect.kind === "contrast")
      rgb = rgb.map((value) => (value - 0.5) * Math.max(0, 1 + (effect.params.amount ?? 0) / 100) + 0.5);
    else if (effect.kind === "saturation") {
      const luma = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
      const amount = Math.max(0, (effect.params.amount ?? 100) / 100);
      rgb = rgb.map((value) => luma + (value - luma) * amount);
    } else if (effect.kind === "gamma")
      rgb = rgb.map((value) => Math.max(0, value) ** (1 / Math.max(0.01, (effect.params.amount ?? 100) / 100)));
    else if (effect.kind === "opacity") opacity *= (effect.params.amount ?? 100) / 100;
  }
  const color = rgb.reduce((value, channel) => (value << 8) | Math.round(Math.max(0, Math.min(1, channel)) * 255), 0);
  return {
    positionX,
    positionY,
    scaleX: Math.max(0.001, scaleX),
    scaleY: Math.max(0.001, scaleY),
    rotation,
    opacity: Math.max(0, Math.min(1, opacity)),
    color,
  };
}
