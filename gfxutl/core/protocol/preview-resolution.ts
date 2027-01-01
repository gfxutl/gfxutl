/** Returns the native device pixel ratio without reducing high-density displays. */
export function nativePreviewPixelRatio(devicePixelRatio: number) {
  return Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
}

export interface PreviewPixelSize {
  width: number;
  height: number;
}

/** Logical renderer dimensions whose backing buffer matches the physical viewport. */
export function nativePreviewViewport(
  width: number,
  height: number,
  devicePixelRatio: number,
  pixels?: PreviewPixelSize,
) {
  const dpr = nativePreviewPixelRatio(devicePixelRatio);
  const logicalSize = (cssSize: number, measuredPixels?: number) => {
    const physical =
      measuredPixels !== undefined && Number.isFinite(measuredPixels) && measuredPixels > 0
        ? Math.max(1, Math.round(measuredPixels))
        : Math.max(1, Math.round((Number.isFinite(cssSize) && cssSize > 0 ? cssSize : 1) * dpr));
    const logical = physical / dpr;
    // Three.js floors logical * DPR. Avoid rounding a division result down to
    // one pixel below the browser's integer device-pixel measurement.
    return Math.floor(logical * dpr) === physical ? logical : (physical + 1e-7) / dpr;
  };
  return { width: logicalSize(width, pixels?.width), height: logicalSize(height, pixels?.height), dpr };
}
