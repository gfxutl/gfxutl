import { PreviewAccessUnit } from "./worker-types";

import type { WorkerContext } from "./worker-context";
export function previewFrameKey(
  runtimeContext: Pick<WorkerContext, "previewContentRevision" | "canvas" | "previewFps">,
  time: number,
  fps = runtimeContext.previewFps,
) {
  return `${runtimeContext.previewContentRevision}:${fps}:${runtimeContext.canvas?.width ?? 0}x${runtimeContext.canvas?.height ?? 0}:${Math.max(0, Math.floor(time * fps + 1e-6))}`;
}

export function invalidatePreviewCache(
  runtimeContext: Pick<
    WorkerContext,
    | "previewContentRevision"
    | "lastPreviewCaptureMs"
    | "cache"
    | "decodedPreviewQueue"
    | "previewEncodeTickets"
    | "presentedPreviewFrame"
  >,
) {
  runtimeContext.previewContentRevision++;
  runtimeContext.lastPreviewCaptureMs = 0;
  runtimeContext.cache.clear();
  runtimeContext.decodedPreviewQueue.clear();
  runtimeContext.previewEncodeTickets.clear();
  runtimeContext.presentedPreviewFrame.clear();
}

export function flushCacheStatus(
  runtimeContext: Pick<WorkerContext, "cacheStatusTimer" | "worker" | "cache" | "lastCacheStatus" | "send">,
) {
  if (runtimeContext.cacheStatusTimer) runtimeContext.worker.clearTimeout(runtimeContext.cacheStatusTimer);
  runtimeContext.cacheStatusTimer = 0;
  const signature = `${runtimeContext.cache.usedBytes}:${runtimeContext.cache.maxBytes}:${runtimeContext.cache.size}`;
  if (signature === runtimeContext.lastCacheStatus) return;
  runtimeContext.lastCacheStatus = signature;
  runtimeContext.send({
    type: "cache",
    usedBytes: runtimeContext.cache.usedBytes,
    maxBytes: runtimeContext.cache.maxBytes,
    entries: runtimeContext.cache.size,
  });
}

export function rebalanceMemory(
  runtimeContext: Pick<
    WorkerContext,
    | "audioWaveformCache"
    | "OwnedResources"
    | "decodedPreviewQueue"
    | "presentedPreviewFrame"
    | "cachedPreviewSurface"
    | "timelineThumbnailCacheBytes"
    | "requestedPreviewMaxBytes"
    | "WORKER_MEMORY_BUDGET"
    | "cache"
    | "memoryPreviewScale"
    | "graphics"
    | "fullResolutionImages"
    | "mediaBuffer"
  >,
  state = runtimeContext.mediaBuffer.state(),
) {
  const waveformBytes = [...runtimeContext.audioWaveformCache.values()].reduce(
    (bytes, peaks) => bytes + peaks.length * 8,
    0,
  );
  const gpuBytes = runtimeContext.OwnedResources.gpuBytes;
  // Reserve space for swap chains, shadow maps and opaque codec/driver overhead.
  const decodedBytes =
    runtimeContext.decodedPreviewQueue.usedBytes +
    runtimeContext.presentedPreviewFrame.usedBytes +
    (runtimeContext.cachedPreviewSurface?.frame
      ? runtimeContext.cachedPreviewSurface.frame.displayWidth *
        runtimeContext.cachedPreviewSurface.frame.displayHeight *
        4
      : 0);
  const otherBytes =
    state.usedBytes +
    gpuBytes +
    decodedBytes +
    runtimeContext.timelineThumbnailCacheBytes +
    waveformBytes +
    64 * 1024 * 1024;
  runtimeContext.cache.setMaxBytes(
    Math.max(0, Math.min(runtimeContext.requestedPreviewMaxBytes, runtimeContext.WORKER_MEMORY_BUDGET - otherBytes)),
  );
  if (!runtimeContext.fullResolutionImages) {
    // Estimate full-resolution target cost to avoid oscillating as targets resize.
    const projectedGpuBytes = gpuBytes / (runtimeContext.memoryPreviewScale * runtimeContext.memoryPreviewScale);
    const availableGpuBytes = Math.max(8 * 1024 * 1024, 128 * 1024 * 1024 - state.usedBytes);
    const desiredScale = Math.min(
      1,
      Math.sqrt(availableGpuBytes / Math.max(1, projectedGpuBytes)),
      Math.sqrt((128 * 1024 * 1024) / Math.max(1, state.usedBytes)),
    );
    runtimeContext.memoryPreviewScale = Math.max(
      0.25,
      Math.min(desiredScale, runtimeContext.memoryPreviewScale + 0.05),
    );
    runtimeContext.graphics?.setMemoryPressure(runtimeContext.memoryPreviewScale);
  }
  return {
    totalEstimatedBytes: otherBytes + runtimeContext.cache.usedBytes,
    totalBudgetBytes: runtimeContext.WORKER_MEMORY_BUDGET,
    renderTargetBytes: gpuBytes,
  };
}

export function cacheStatus(
  runtimeContext: Pick<WorkerContext, "rebalanceMemory" | "flushCacheStatus" | "cacheStatusTimer" | "worker">,
  immediate = false,
) {
  runtimeContext.rebalanceMemory();
  if (immediate) {
    runtimeContext.flushCacheStatus();
    return;
  }
  if (!runtimeContext.cacheStatusTimer)
    runtimeContext.cacheStatusTimer = runtimeContext.worker.setTimeout(runtimeContext.flushCacheStatus, 250);
}

export function setupEncoder(
  runtimeContext: Pick<
    WorkerContext,
    | "projectGeneration"
    | "encoderSession"
    | "previewEncodeTickets"
    | "ramPreviewEnabled"
    | "worker"
    | "canvas"
    | "encoderSize"
    | "encoder"
    | "previewContentRevision"
    | "cache"
    | "cacheStatus"
    | "VideoEncoder"
    | "previewFps"
  >,
) {
  const generation = runtimeContext.projectGeneration;
  const session = ++runtimeContext.encoderSession;
  runtimeContext.previewEncodeTickets.clear();
  if (!runtimeContext.ramPreviewEnabled || !("VideoEncoder" in runtimeContext.worker) || !runtimeContext.canvas) return;
  const codedWidth = Math.max(2, Math.floor(runtimeContext.canvas.width / 2) * 2);
  const codedHeight = Math.max(2, Math.floor(runtimeContext.canvas.height / 2) * 2);
  runtimeContext.encoderSize = `${runtimeContext.canvas.width}x${runtimeContext.canvas.height}`;
  try {
    runtimeContext.encoder = new runtimeContext.VideoEncoder({
      output(chunk) {
        const ticket = runtimeContext.previewEncodeTickets.get(chunk.timestamp);
        if (generation !== runtimeContext.projectGeneration || session !== runtimeContext.encoderSession || !ticket)
          return;
        runtimeContext.previewEncodeTickets.delete(chunk.timestamp);
        if (ticket.revision !== runtimeContext.previewContentRevision) return;
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        runtimeContext.cache.set(ticket.key, {
          data: bytes,
          timestamp: ticket.timestamp,
          duration: Math.round(1_000_000 / ticket.fps),
          codedWidth,
          codedHeight,
          fps: ticket.fps,
          revision: ticket.revision,
        });
        runtimeContext.cacheStatus();
      },
      error() {
        if (session === runtimeContext.encoderSession) {
          runtimeContext.encoder = null;
          runtimeContext.previewEncodeTickets.clear();
        }
      },
    });
    const configuration: VideoEncoderConfig = {
      codec: "avc1.42001f",
      width: codedWidth,
      height: codedHeight,
      bitrate: 3_000_000,
      framerate: runtimeContext.previewFps,
      avc: { format: "annexb" },
      hardwareAcceleration: "prefer-hardware",
    };
    try {
      runtimeContext.encoder.configure(configuration);
    } catch {
      runtimeContext.encoder.configure({ ...configuration, hardwareAcceleration: "no-preference" });
    }
  } catch {
    try {
      runtimeContext.encoder?.close();
    } catch {
      /* Configuration may already have closed it. */
    }
    runtimeContext.encoder = null;
  }
}

export function encodePreviewFrame(
  runtimeContext: Pick<
    WorkerContext,
    | "VideoFrame"
    | "encoder"
    | "setupEncoder"
    | "encoderSize"
    | "previewEncodeTickets"
    | "previewFrameKey"
    | "cache"
    | "previewEncodeSequence"
    | "previewContentRevision"
  >,
  source: VideoFrame,
  time: number,
  fps: number,
) {
  if (runtimeContext.encoderSize !== `${source.displayWidth}x${source.displayHeight}`) {
    runtimeContext.encoder?.close();
    runtimeContext.encoder = null;
    runtimeContext.setupEncoder();
  }
  if (
    !runtimeContext.encoder ||
    runtimeContext.encoder.encodeQueueSize >= 1 ||
    runtimeContext.previewEncodeTickets.size >= 2
  )
    return false;
  const key = runtimeContext.previewFrameKey(time, fps);
  if (
    runtimeContext.cache.get(key) ||
    [...runtimeContext.previewEncodeTickets.values()].some((ticket) => ticket.key === key)
  )
    return false;
  const timestamp = ++runtimeContext.previewEncodeSequence * 100_000;
  let frame: VideoFrame | undefined;
  try {
    frame = new runtimeContext.VideoFrame(source, { timestamp, duration: Math.round(1_000_000 / fps) });
    runtimeContext.previewEncodeTickets.set(timestamp, {
      key,
      revision: runtimeContext.previewContentRevision,
      timestamp: Math.round(time * 1_000_000),
      fps,
    });
    runtimeContext.encoder.encode(frame, { keyFrame: true });
    return true;
  } catch {
    runtimeContext.previewEncodeTickets.delete(timestamp);
    return false;
  } finally {
    frame?.close();
  }
}

export function ensureCachedPreviewSurface(
  runtimeContext: Pick<WorkerContext, "cachedPreviewSurface" | "THREE" | "cachedPreviewScene">,
) {
  if (runtimeContext.cachedPreviewSurface) return runtimeContext.cachedPreviewSurface;
  const texture = new runtimeContext.THREE.VideoFrameTexture();
  texture.colorSpace = runtimeContext.THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  const material = new runtimeContext.THREE.MeshBasicMaterial({
    map: texture,
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new runtimeContext.THREE.Mesh(new runtimeContext.THREE.PlaneGeometry(16, 9), material);
  mesh.position.z = 9;
  mesh.renderOrder = 100_000;
  runtimeContext.cachedPreviewScene.add(mesh);
  runtimeContext.cachedPreviewSurface = { mesh, texture, frame: null };
  return runtimeContext.cachedPreviewSurface;
}

export async function decodeCachedFrame(
  runtimeContext: Pick<
    WorkerContext,
    | "worker"
    | "resetPreviewDecoder"
    | "previewDecoderSize"
    | "previewDecoder"
    | "previewDecodeFlushTimer"
    | "pendingPreviewDecode"
    | "VideoDecoder"
    | "EncodedVideoChunk"
  >,
  unit: PreviewAccessUnit,
) {
  if (!("VideoDecoder" in runtimeContext.worker)) return null;
  const size = `${unit.codedWidth}x${unit.codedHeight}`;
  if (
    !runtimeContext.previewDecoder ||
    runtimeContext.previewDecoder.state === "closed" ||
    runtimeContext.previewDecoderSize !== size
  ) {
    runtimeContext.resetPreviewDecoder();
    runtimeContext.previewDecoderSize = size;
    runtimeContext.previewDecoder = new runtimeContext.VideoDecoder({
      output(frame) {
        if (runtimeContext.previewDecodeFlushTimer)
          runtimeContext.worker.clearTimeout(runtimeContext.previewDecodeFlushTimer);
        runtimeContext.previewDecodeFlushTimer = 0;
        const resolve = runtimeContext.pendingPreviewDecode;
        runtimeContext.pendingPreviewDecode = null;
        if (resolve) resolve(frame);
        else frame.close();
      },
      error() {
        if (runtimeContext.previewDecodeFlushTimer)
          runtimeContext.worker.clearTimeout(runtimeContext.previewDecodeFlushTimer);
        runtimeContext.previewDecodeFlushTimer = 0;
        const resolve = runtimeContext.pendingPreviewDecode;
        runtimeContext.pendingPreviewDecode = null;
        runtimeContext.previewDecoder = null;
        resolve?.(null);
      },
    });
    const configuration: VideoDecoderConfig = {
      codec: "avc1.42001f",
      codedWidth: unit.codedWidth,
      codedHeight: unit.codedHeight,
      hardwareAcceleration: "prefer-hardware",
    };
    try {
      runtimeContext.previewDecoder.configure(configuration);
    } catch {
      runtimeContext.previewDecoder.configure({ ...configuration, hardwareAcceleration: "no-preference" });
    }
  }
  return new Promise<VideoFrame | null>((resolve) => {
    try {
      runtimeContext.pendingPreviewDecode = resolve;
      runtimeContext.previewDecoder!.decode(
        new runtimeContext.EncodedVideoChunk({
          type: "key",
          timestamp: unit.timestamp,
          duration: unit.duration,
          data: unit.data,
        }),
      );
      // Most decoders emit without flush. Give them that fast path and only
      // flush isolated keyframes as a compatibility fallback.
      runtimeContext.previewDecodeFlushTimer = runtimeContext.worker.setTimeout(() => {
        runtimeContext.previewDecodeFlushTimer = 0;
        if (runtimeContext.pendingPreviewDecode !== resolve || !runtimeContext.previewDecoder) return;
        void runtimeContext.previewDecoder
          .flush()
          .then(() => {
            if (runtimeContext.pendingPreviewDecode === resolve) {
              runtimeContext.pendingPreviewDecode = null;
              resolve(null);
            }
          })
          .catch(() => {
            if (runtimeContext.pendingPreviewDecode === resolve) {
              runtimeContext.pendingPreviewDecode = null;
              runtimeContext.resetPreviewDecoder();
              resolve(null);
            }
          });
      }, 4);
    } catch {
      runtimeContext.pendingPreviewDecode = null;
      runtimeContext.resetPreviewDecoder();
      resolve(null);
    }
  });
}

export function resetPreviewDecoder(
  runtimeContext: Pick<
    WorkerContext,
    "previewDecodeFlushTimer" | "worker" | "pendingPreviewDecode" | "previewDecoder" | "previewDecoderSize"
  >,
) {
  if (runtimeContext.previewDecodeFlushTimer)
    runtimeContext.worker.clearTimeout(runtimeContext.previewDecodeFlushTimer);
  runtimeContext.previewDecodeFlushTimer = 0;
  const resolve = runtimeContext.pendingPreviewDecode;
  runtimeContext.pendingPreviewDecode = null;
  resolve?.(null);
  try {
    runtimeContext.previewDecoder?.close();
  } catch {
    /* Decoder may already be closed by an error. */
  }
  runtimeContext.previewDecoder = null;
  runtimeContext.previewDecoderSize = "";
}

export async function renderCachedPreview(
  runtimeContext: Pick<
    WorkerContext,
    | "graphics"
    | "ramPreviewEnabled"
    | "performance"
    | "previewFrameKey"
    | "presentedPreviewFrame"
    | "cache"
    | "decodeCachedFrame"
    | "decodedPreviewQueue"
    | "ensureCachedPreviewSurface"
    | "frameRetirement"
    | "cachedPreviewScene"
    | "cachedPreviewCamera"
    | "frameTiming"
    | "completePreviewPresentation"
  >,
  time: number,
  fps: number,
  isCurrent: () => boolean = () => true,
) {
  if (!runtimeContext.graphics || !runtimeContext.ramPreviewEnabled) return false;
  const cachedDecodeStartedAt = runtimeContext.performance.now();
  const key = runtimeContext.previewFrameKey(time, fps);
  const presented = runtimeContext.presentedPreviewFrame.clone(key, time);
  const unit = presented ? null : runtimeContext.cache.get(key);
  if (!presented && !unit) return false;
  const frame =
    presented ?? (await runtimeContext.decodedPreviewQueue.take(key, () => runtimeContext.decodeCachedFrame(unit!)));
  if (!frame) return false;
  if (!isCurrent()) {
    frame.close();
    return false;
  }
  const surface = runtimeContext.ensureCachedPreviewSurface();
  const retired = surface.frame;
  surface.frame = frame;
  surface.texture.setFrame(frame);
  surface.mesh.visible = true;
  try {
    await runtimeContext.frameRetirement.waitForSlot();
    if (!isCurrent()) return false;
    const startedAt = runtimeContext.performance.now();
    runtimeContext.graphics.renderCached(runtimeContext.cachedPreviewScene, runtimeContext.cachedPreviewCamera);
    if (runtimeContext.frameTiming) {
      runtimeContext.frameTiming.submitMs = runtimeContext.performance.now() - startedAt;
      runtimeContext.frameTiming.decodeMs = startedAt - cachedDecodeStartedAt;
    }
    for (let offset = 1; offset <= 2; offset++) {
      const nextKey = runtimeContext.previewFrameKey((Math.floor(time * fps + 1e-6) + offset) / fps, fps);
      const next = runtimeContext.cache.get(nextKey);
      if (next) runtimeContext.decodedPreviewQueue.prefetch(nextKey, () => runtimeContext.decodeCachedFrame(next));
    }
  } finally {
    runtimeContext.completePreviewPresentation(retired ? [retired] : []);
  }
  return true;
}
