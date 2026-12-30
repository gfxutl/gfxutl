export const PANEL_RESIZE_END_EVENT = "gfxutl:panel-resize-end";

export function createAnimationFrameBatch<T>(
  requestFrame: (callback: FrameRequestCallback) => number,
  cancelFrame: (handle: number) => void,
  apply: (value: T) => void,
) {
  let frame: number | null = null;
  let pending: T | undefined;
  let hasPending = false;

  const run = () => {
    frame = null;
    if (!hasPending) return;
    const value = pending as T;
    pending = undefined;
    hasPending = false;
    apply(value);
  };

  return {
    schedule(value: T) {
      pending = value;
      hasPending = true;
      if (frame === null) frame = requestFrame(run);
    },
    flush() {
      if (frame !== null) {
        cancelFrame(frame);
        frame = null;
      }
      run();
    },
    cancel() {
      if (frame !== null) cancelFrame(frame);
      frame = null;
      pending = undefined;
      hasPending = false;
    },
  };
}
