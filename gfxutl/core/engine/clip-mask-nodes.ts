import { abs, atan, cos, float, length, luminance, max, mix, smoothstep, vec2, vec4 } from "three/tsl";
import type { ClipMask } from "../protocol/engine-protocol";

type Node = any;
type MaskScalar = (mask: ClipMask, parameter: string, fallback: number) => Node;
type MaskSampler = (assetId: string, coordinates: Node) => Node | undefined;

function rotatePoint(point: Node, degrees: Node) {
  const angle = degrees.mul(Math.PI / 180);
  return vec2(
    point.x.mul(angle.cos()).sub(point.y.mul(angle.sin())),
    point.x.mul(angle.sin()).add(point.y.mul(angle.cos())),
  );
}

function maskDistance(mask: ClipMask, coordinates: Node, scalar: (key: string, fallback: number) => Node) {
  const halfWidth = scalar("width", 100).div(200).max(0.0001);
  const halfHeight = scalar("height", 100).div(200).max(0.0001);
  const point = rotatePoint(
    coordinates.sub(vec2(scalar("x", 50).div(100), float(1).sub(scalar("y", 50).div(100)))),
    scalar("rotation", 0).negate(),
  );
  const normalized = point.div(vec2(halfWidth, halfHeight));
  if (mask.shape === "ellipse") return length(normalized);
  if (mask.shape === "diamond") return abs(normalized.x).add(abs(normalized.y));
  if (mask.shape === "star") {
    const angle = atan(normalized.y, normalized.x);
    const radius = length(normalized);
    const boundary = float(0.72).add(cos(angle.mul(5)).mul(0.28));
    return radius.div(boundary);
  }
  const rectangle = max(abs(normalized.x), abs(normalized.y));
  if (mask.shape !== "roundedRectangle") return rectangle;
  const roundness = scalar("roundness", 25).div(100).clamp(0, 1);
  return mix(rectangle, length(normalized), roundness.mul(0.45));
}

export function applyClipMaskNodes(
  input: Node,
  masks: readonly ClipMask[],
  coordinates: Node,
  sampleMask?: MaskSampler,
  resolveScalar?: MaskScalar,
) {
  let combinedMask: Node | null = null;
  for (const mask of masks) {
    if (!mask.enabled) continue;
    const scalar = (key: string, fallback: number) =>
      resolveScalar
        ? resolveScalar(mask, key, fallback)
        : float((mask as unknown as Record<string, number>)[key] ?? fallback);
    const edge = maskDistance(mask, coordinates, scalar);
    const feather = scalar("feather", 0).div(100).max(0.0001);
    let value: Node = float(1)
      .sub(smoothstep(float(1).sub(feather).max(0), 1, edge))
      .mul(scalar("opacity", 100).div(100).clamp(0, 1));
    if (mask.sourceAssetId && sampleMask) {
      const halfWidth = scalar("width", 100).div(200).max(0.0001);
      const halfHeight = scalar("height", 100).div(200).max(0.0001);
      const point = rotatePoint(
        coordinates.sub(vec2(scalar("x", 50).div(100), float(1).sub(scalar("y", 50).div(100)))),
        scalar("rotation", 0).negate(),
      );
      const maskTexture = sampleMask(mask.sourceAssetId, point.div(vec2(halfWidth, halfHeight)).mul(0.5).add(0.5));
      if (maskTexture)
        value = value.mul(mask.sourceChannel === "luminance" ? luminance(maskTexture.rgb) : maskTexture.a);
    }
    if (mask.inverted) value = float(1).sub(value);
    if (combinedMask === null) combinedMask = mask.mode === "subtract" ? float(1).sub(value) : value;
    else if (mask.mode === "add") combinedMask = max(combinedMask, value);
    else if (mask.mode === "subtract") combinedMask = combinedMask.mul(float(1).sub(value));
    else combinedMask = combinedMask.mul(value);
  }
  return combinedMask === null ? input : vec4(input.rgb, input.a.mul(combinedMask));
}
