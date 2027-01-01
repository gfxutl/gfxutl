import { ByteLru } from "../../core/byte-lru";

export const TIMELINE_THUMBNAIL_WIDTH = 72;

export const TIMELINE_THUMBNAIL_RASTER_WIDTH = 144;

export const TIMELINE_THUMBNAIL_CACHE_LIMIT = 160;

export const TIMELINE_THUMBNAIL_CONCURRENCY = 2;

export const timelineThumbnailCache = new ByteLru<string, HTMLCanvasElement>(
  16 * 1024 * 1024,
  TIMELINE_THUMBNAIL_CACHE_LIMIT,
);

export interface PendingTimelineThumbnail {
  promise: Promise<HTMLCanvasElement>;
  controller: AbortController;
  subscribers: number;
  settled: boolean;
  key: string;
}

export interface TimelineThumbnailJob {
  run: () => Promise<void>;
  reject: (reason: unknown) => void;
  signal?: AbortSignal;
  started: boolean;
  onAbort?: () => void;
}

export const pendingTimelineThumbnails = new Map<string, PendingTimelineThumbnail>();

export const timelineThumbnailQueue: TimelineThumbnailJob[] = [];

export let activeTimelineThumbnailRequests = 0;

export function getTimelineThumbnailCanvas(
  controller: import("../../core/interface").EditorController,
  assetId: string,
  assetRevision: string,
  time: number,
  cssHeight: number,
  signal?: AbortSignal,
) {
  if (signal?.aborted) return Promise.reject<HTMLCanvasElement>(new DOMException("Thumbnail canceled", "AbortError"));
  const scale = Math.min(2, window.devicePixelRatio || 1, 256 / Math.max(1, cssHeight));
  const width = Math.max(1, Math.round(TIMELINE_THUMBNAIL_RASTER_WIDTH * scale));
  const height = Math.max(1, Math.round(cssHeight * scale));
  const key = `${assetId}:${assetRevision}:${time.toFixed(6)}:${width}x${height}`;
  const cached = timelineThumbnailCache.get(key);
  if (cached) {
    return Promise.resolve(cached);
  }

  let pending = pendingTimelineThumbnails.get(key);
  if (!pending) {
    const requestController = new AbortController();
    pending = {
      key,
      controller: requestController,
      subscribers: 0,
      settled: false,
      promise: undefined as unknown as Promise<HTMLCanvasElement>,
    };
    const entry = pending;
    entry.promise = scheduleTimelineThumbnail(
      () => controller.getMediaThumbnail(assetId, time, { width, height }, requestController.signal),
      requestController.signal,
    )
      .then((thumbnail) => {
        const raster = thumbnail.frame ?? thumbnail.bitmap;
        if (!raster) throw new Error("Timeline thumbnail has no raster image");
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) {
          raster.close();
          throw new Error("Timeline thumbnail canvas is unavailable");
        }
        try {
          context.drawImage(raster, 0, 0, width, height);
        } finally {
          raster.close();
        }
        if (requestController.signal.aborted) throw new DOMException("Thumbnail canceled", "AbortError");
        timelineThumbnailCache.set(key, canvas, canvas.width * canvas.height * 4);
        return canvas;
      })
      .finally(() => {
        entry.settled = true;
        if (pendingTimelineThumbnails.get(key) === entry) pendingTimelineThumbnails.delete(key);
      });
    pendingTimelineThumbnails.set(key, entry);
  }
  return subscribeTimelineThumbnail(pending, signal);
}

export function scheduleTimelineThumbnail<T>(request: () => Promise<T>, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Thumbnail canceled", "AbortError"));
      return;
    }
    const job: TimelineThumbnailJob = {
      started: false,
      signal,
      reject,
      run: async () => {
        if (signal?.aborted) {
          reject(new DOMException("Thumbnail canceled", "AbortError"));
          return;
        }
        try {
          resolve(await request());
        } catch (error) {
          reject(error);
        }
      },
    };
    job.onAbort = () => {
      if (job.started) return;
      const index = timelineThumbnailQueue.indexOf(job);
      if (index >= 0) timelineThumbnailQueue.splice(index, 1);
      reject(new DOMException("Thumbnail canceled", "AbortError"));
    };
    signal?.addEventListener("abort", job.onAbort, { once: true });
    timelineThumbnailQueue.push(job);
    drainTimelineThumbnailQueue();
  });
}

export function drainTimelineThumbnailQueue() {
  while (activeTimelineThumbnailRequests < TIMELINE_THUMBNAIL_CONCURRENCY && timelineThumbnailQueue.length) {
    const job = timelineThumbnailQueue.shift()!;
    job.started = true;
    if (job.onAbort) job.signal?.removeEventListener("abort", job.onAbort);
    activeTimelineThumbnailRequests++;
    void job.run().finally(() => {
      activeTimelineThumbnailRequests--;
      drainTimelineThumbnailQueue();
    });
  }
}

export function subscribeTimelineThumbnail(entry: PendingTimelineThumbnail, signal?: AbortSignal) {
  if (signal?.aborted) return Promise.reject<HTMLCanvasElement>(new DOMException("Thumbnail canceled", "AbortError"));
  entry.subscribers++;
  return new Promise<HTMLCanvasElement>((resolve, reject) => {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      signal?.removeEventListener("abort", onAbort);
      entry.subscribers = Math.max(0, entry.subscribers - 1);
      if (!entry.settled && entry.subscribers === 0) {
        if (pendingTimelineThumbnails.get(entry.key) === entry) pendingTimelineThumbnails.delete(entry.key);
        entry.controller.abort();
      }
    };
    const onAbort = () => {
      release();
      reject(new DOMException("Thumbnail canceled", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    void entry.promise.then(
      (canvas) => {
        if (signal?.aborted) return;
        release();
        resolve(canvas);
      },
      (error) => {
        release();
        reject(error);
      },
    );
  });
}

export function thumbnailRetryDelay(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Thumbnail canceled", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Thumbnail canceled", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

export function timelineThumbnailSampleStep(pxPerSecond: number, fps: number) {
  const baseStep = 1 / Math.max(1, Math.min(120, fps));
  const idealStep = TIMELINE_THUMBNAIL_WIDTH / Math.max(0.001, pxPerSecond);
  const level = Math.max(0, Math.round(Math.log2(Math.max(1, idealStep / baseStep))));
  return baseStep * 2 ** level;
}
