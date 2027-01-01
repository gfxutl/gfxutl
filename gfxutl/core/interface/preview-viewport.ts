import { nativePreviewPixelRatio, nativePreviewViewport, type PreviewPixelSize } from "../protocol/preview-resolution";

/** Observes browser pixel snapping as well as CSS size and monitor/zoom changes. */
export function observePreviewViewport(element: HTMLElement, target: Window, onChange: () => void) {
  let observed: { width: number; height: number; dpr: number; pixels: PreviewPixelSize } | undefined;
  let query: MediaQueryList | null = null;
  const measure = () => {
    const rect = element.getBoundingClientRect();
    const dpr = nativePreviewPixelRatio(target.devicePixelRatio);
    const current =
      observed &&
      observed.dpr === dpr &&
      Math.abs(observed.width - rect.width) < 0.001 &&
      Math.abs(observed.height - rect.height) < 0.001;
    return nativePreviewViewport(rect.width, rect.height, dpr, current ? observed?.pixels : undefined);
  };
  const observer = new ResizeObserver((entries) => {
    const entry = entries.find((item) => item.target === element);
    const pixels = entry?.devicePixelContentBoxSize?.[0];
    observed =
      entry && pixels
        ? {
            width: entry.contentRect.width,
            height: entry.contentRect.height,
            dpr: nativePreviewPixelRatio(target.devicePixelRatio),
            pixels: { width: pixels.inlineSize, height: pixels.blockSize },
          }
        : undefined;
    onChange();
  });
  try {
    observer.observe(element, { box: "device-pixel-content-box" });
  } catch {
    observer.observe(element);
  }

  const changedDpr = () => {
    query?.removeEventListener("change", changedDpr);
    observed = undefined;
    listenDpr();
    onChange();
  };
  const listenDpr = () => {
    query = target.matchMedia(`(resolution: ${target.devicePixelRatio}dppx)`);
    query.addEventListener("change", changedDpr);
  };
  listenDpr();
  return {
    measure,
    disconnect() {
      observer.disconnect();
      query?.removeEventListener("change", changedDpr);
    },
  };
}
