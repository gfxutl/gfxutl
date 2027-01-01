import { MediaRuntime, ImageRuntime, ModelRuntime } from "./worker-types";

import * as THREE from "three/webgpu";

import { VideoSampleSink } from "mediabunny";
import type { EngineRequest, SvgAssetSpec } from "../protocol/engine-protocol";

import type { WorkerContext, AssetPublication } from "./worker-context";
export function createMediaInput(
  runtimeContext: Pick<WorkerContext, "ALL_FORMATS" | "Input">,
  source: {
    mediaSource: import("mediabunny").BlobSource;
    initMediaSource?: import("mediabunny").BlobSource;
  },
) {
  const initInput = source.initMediaSource
    ? new runtimeContext.Input({ formats: runtimeContext.ALL_FORMATS, source: source.initMediaSource })
    : undefined;
  return {
    input: new runtimeContext.Input({
      formats: runtimeContext.ALL_FORMATS,
      source: source.mediaSource,
      ...(initInput ? { initInput } : {}),
    }),
    initInput,
  };
}

export function disposeMediaRuntime(_runtimeContext: Pick<WorkerContext, never>, runtime: MediaRuntime) {
  runtime.input.dispose();
  runtime.initInput?.dispose();
}

export function detachAssetInstances(
  runtimeContext: Pick<
    WorkerContext,
    | "bufferedAssets"
    | "graphics"
    | "evictTimelineThumbnails"
    | "audioWaveformCache"
    | "mediaRuntimes"
    | "thumbnailMediaRuntimes"
    | "waveformMediaRuntimes"
    | "removeVideoSurface"
    | "videoSurfaces"
    | "removeImageSurface"
    | "imageSurfaces"
    | "imageRuntimes"
    | "removeModelSurface"
    | "modelSurfaces"
    | "modelRuntimes"
  >,
  assetId: string,
) {
  runtimeContext.bufferedAssets.delete(assetId);
  runtimeContext.graphics?.invalidateTextures();
  runtimeContext.evictTimelineThumbnails(assetId);
  runtimeContext.audioWaveformCache.delete(assetId);
  runtimeContext.mediaRuntimes.delete(assetId);
  runtimeContext.thumbnailMediaRuntimes.delete(assetId);
  runtimeContext.waveformMediaRuntimes.delete(assetId);
  for (const [clipId, surface] of runtimeContext.videoSurfaces)
    if (surface.assetId === assetId) runtimeContext.removeVideoSurface(clipId);

  for (const [clipId, surface] of runtimeContext.imageSurfaces)
    if (surface.assetId === assetId) runtimeContext.removeImageSurface(clipId);
  runtimeContext.imageRuntimes.delete(assetId);

  for (const [clipId, surface] of runtimeContext.modelSurfaces)
    if (surface.assetId === assetId) runtimeContext.removeModelSurface(clipId);
  runtimeContext.modelRuntimes.delete(assetId);
}

export function sendMediaBufferState(
  runtimeContext: Pick<WorkerContext, "rebalanceMemory" | "lastMediaBufferStatus" | "send" | "mediaBuffer">,
  state = runtimeContext.mediaBuffer.state(),
) {
  const memory = runtimeContext.rebalanceMemory(state);
  const signature = JSON.stringify([state, memory]);
  if (signature === runtimeContext.lastMediaBufferStatus) return;
  runtimeContext.lastMediaBufferStatus = signature;
  runtimeContext.send({ type: "media-buffer-state", ...state, ...memory });
}

export function reconcileMediaBuffer(runtimeContext: Pick<WorkerContext, "mediaBuffer" | "sendMediaBufferState">) {
  runtimeContext.sendMediaBufferState(runtimeContext.mediaBuffer.reconcile());
}

export function flushAssetPublications(runtimeContext: Pick<WorkerContext, "pendingAssetPublications">) {
  for (const publish of runtimeContext.pendingAssetPublications.values()) publish();
  runtimeContext.pendingAssetPublications.clear();
}

export async function hydrateBufferedAsset(
  runtimeContext: Pick<
    WorkerContext,
    "bufferedAssets" | "hydrateModel" | "hydrateImage" | "hydrateSvgImage" | "hydrateMedia" | "publishAssetNow"
  >,
  assetId: string,
  publish: AssetPublication = runtimeContext.publishAssetNow,
) {
  const registration = runtimeContext.bufferedAssets.get(assetId);
  if (!registration) throw new Error(`メディア ${assetId} の登録情報がありません`);
  if (registration.kind === "media") await runtimeContext.hydrateMedia(assetId, publish);
  else if (registration.kind === "image") {
    if (registration.svg) await runtimeContext.hydrateSvgImage(assetId, registration.svg, publish);
    else await runtimeContext.hydrateImage(assetId, publish);
  } else await runtimeContext.hydrateModel(assetId, publish);
}

export async function loadRequestedMediaBufferAsset(
  runtimeContext: Pick<
    WorkerContext,
    "bufferedAssets" | "mediaBuffer" | "requestedGeneration" | "assetPreparationLane"
  >,
  message: Extract<EngineRequest, { type: "media-buffer-load" }>,
) {
  const registration = runtimeContext.bufferedAssets.get(message.assetId) ?? {
    kind:
      message.kind === "image"
        ? ("image" as const)
        : message.kind === "model"
          ? ("model" as const)
          : ("media" as const),
    source: message.source,
  };
  registration.source = message.source;
  registration.svg = message.svg;
  await runtimeContext.mediaBuffer.load(message.assetId, message.source, message.file, message.initFile);
  runtimeContext.bufferedAssets.set(message.assetId, registration);
  runtimeContext.assetPreparationLane.enqueue({
    assetId: message.assetId,
    generation: runtimeContext.requestedGeneration,
  });
}

export async function hydrateMedia(
  runtimeContext: Pick<
    WorkerContext,
    | "createMediaInput"
    | "VideoSampleSink"
    | "AudioSampleSink"
    | "disposeMediaRuntime"
    | "mediaBuffer"
    | "mediaRuntimes"
    | "publishAssetNow"
  >,
  assetId: string,
  publish: AssetPublication = runtimeContext.publishAssetNow,
) {
  const runtime = await runtimeContext.mediaBuffer.instantiate<MediaRuntime>(
    assetId,
    "mediabunny-input",
    async (workerSource) => {
      const { input, initInput } = runtimeContext.createMediaInput(workerSource);
      try {
        if (!(await input.canRead())) throw new Error("未対応のメディア形式です");
        const [durationFromMetadata, video, audio] = await Promise.all([
          input.getDurationFromMetadata(),
          input.getPrimaryVideoTrack(),
          input.getPrimaryAudioTrack(),
        ]);
        const duration = durationFromMetadata ?? (await input.computeDuration());
        const codec = video ? await video.getCodec() : audio ? await audio.getCodec() : undefined;
        const [mediaWidth, mediaHeight] = video
          ? await Promise.all([video.getDisplayWidth(), video.getDisplayHeight()])
          : [undefined, undefined];
        return {
          input,
          initInput,
          videoSink: video ? new runtimeContext.VideoSampleSink(video) : undefined,
          audioSink: audio ? new runtimeContext.AudioSampleSink(audio) : undefined,
          duration,
          width: mediaWidth,
          height: mediaHeight,
          codec: codec ?? undefined,
          hasAudio: Boolean(audio),
        };
      } catch (error) {
        input.dispose();
        initInput?.dispose();
        throw error;
      }
    },
    runtimeContext.disposeMediaRuntime,
  );
  publish(() => {
    if (runtimeContext.mediaBuffer.getInstance(assetId, "mediabunny-input") === runtime)
      runtimeContext.mediaRuntimes.set(assetId, runtime);
  });
  return {
    duration: runtime.duration,
    width: runtime.width,
    height: runtime.height,
    codec: runtime.codec,
    hasAudio: runtime.hasAudio,
    sourceProfile: runtimeContext.mediaBuffer.open(assetId).profile,
  };
}

export async function getThumbnailMediaRuntime(
  runtimeContext: Pick<
    WorkerContext,
    "thumbnailMediaRuntimes" | "createMediaInput" | "VideoSampleSink" | "disposeMediaRuntime" | "mediaBuffer"
  >,
  assetId: string,
) {
  const existing = runtimeContext.thumbnailMediaRuntimes.get(assetId);
  if (existing) return existing;
  const runtime = await runtimeContext.mediaBuffer.instantiate<MediaRuntime>(
    assetId,
    "mediabunny-thumbnail-input",
    async (workerSource) => {
      const { input, initInput } = runtimeContext.createMediaInput(workerSource);
      try {
        if (!(await input.canRead())) throw new Error("未対応のメディア形式です");
        const video = await input.getPrimaryVideoTrack();
        if (!video) throw new Error("タイムライン用サムネイルを生成できる映像がありません");
        const duration = (await input.getDurationFromMetadata()) ?? (await input.computeDuration());
        return {
          input,
          initInput,
          videoSink: new runtimeContext.VideoSampleSink(video),
          duration,
          width: await video.getDisplayWidth(),
          height: await video.getDisplayHeight(),
          codec: (await video.getCodec()) ?? undefined,
          hasAudio: false,
        };
      } catch (error) {
        input.dispose();
        initInput?.dispose();
        throw error;
      }
    },
    runtimeContext.disposeMediaRuntime,
  );
  runtimeContext.thumbnailMediaRuntimes.set(assetId, runtime);
  return runtime;
}

export async function getWaveformMediaRuntime(
  runtimeContext: Pick<
    WorkerContext,
    "waveformMediaRuntimes" | "createMediaInput" | "AudioSampleSink" | "disposeMediaRuntime" | "mediaBuffer"
  >,
  assetId: string,
) {
  const existing = runtimeContext.waveformMediaRuntimes.get(assetId);
  if (existing) return existing;
  const runtime = await runtimeContext.mediaBuffer.instantiate<MediaRuntime>(
    assetId,
    "mediabunny-waveform-input",
    async (workerSource) => {
      const { input, initInput } = runtimeContext.createMediaInput(workerSource);
      try {
        if (!(await input.canRead())) throw new Error("未対応のメディア形式です");
        const audio = await input.getPrimaryAudioTrack();
        if (!audio) throw new Error("音声波形を生成できるトラックがありません");
        return {
          input,
          initInput,
          audioSink: new runtimeContext.AudioSampleSink(audio),
          duration: (await input.getDurationFromMetadata()) ?? (await input.computeDuration()),
          codec: (await audio.getCodec()) ?? undefined,
          hasAudio: true,
        };
      } catch (error) {
        input.dispose();
        initInput?.dispose();
        throw error;
      }
    },
    runtimeContext.disposeMediaRuntime,
  );
  runtimeContext.waveformMediaRuntimes.set(assetId, runtime);
  return runtime;
}

export async function inspectMedia(
  runtimeContext: Pick<
    WorkerContext,
    "mediaBuffer" | "bufferedAssets" | "hydrateMedia" | "send" | "reconcileMediaBuffer"
  >,
  message: Extract<EngineRequest, { type: "inspect-media" }>,
) {
  await runtimeContext.mediaBuffer.load(message.assetId, message.source, message.file, message.initFile);
  runtimeContext.bufferedAssets.set(message.assetId, { kind: "media", source: message.source });
  const info = await runtimeContext.hydrateMedia(message.assetId);
  runtimeContext.send({ type: "media-info", requestId: message.requestId, ...info });
  runtimeContext.reconcileMediaBuffer();
}

export function releaseMedia(
  runtimeContext: Pick<WorkerContext, "mediaBuffer" | "bufferedAssets" | "sendMediaBufferState">,
  assetId: string,
) {
  runtimeContext.mediaBuffer.release(assetId);
  runtimeContext.bufferedAssets.delete(assetId);
  runtimeContext.sendMediaBufferState();
}

export async function decodeAudioPreview(
  runtimeContext: Pick<
    WorkerContext,
    | "requestedGeneration"
    | "mediaBuffer"
    | "mediaRuntimes"
    | "pendingAssetPublications"
    | "hydrateMedia"
    | "bufferedAssets"
    | "send"
    | "sendMediaBufferState"
  >,
  message: Extract<EngineRequest, { type: "decode-audio-preview" }>,
) {
  const generation = runtimeContext.requestedGeneration;
  const release = runtimeContext.mediaBuffer.retain(message.assetId);
  try {
    let sink = runtimeContext.mediaRuntimes.get(message.assetId)?.audioSink;
    if (!sink && runtimeContext.bufferedAssets.get(message.assetId)?.kind === "media") {
      // Audio can arrive while a resident file is still being prepared. Share
      // that pending input without publishing scene state from this background lane.
      await runtimeContext.hydrateMedia(message.assetId, (publish) => {
        runtimeContext.pendingAssetPublications.set(message.assetId, () => {
          if (generation === runtimeContext.requestedGeneration) publish();
        });
      });
      sink = runtimeContext.mediaBuffer.getInstance<MediaRuntime>(message.assetId, "mediabunny-input")?.audioSink;
    }
    if (generation !== runtimeContext.requestedGeneration) throw new DOMException("Project changed", "AbortError");
    if (!sink) throw new Error("このメディアに再生可能な音声トラックがありません");
    const chunks: Array<{ timestamp: number; duration: number; sampleRate: number; channels: ArrayBuffer[] }> = [];
    const transfers: ArrayBuffer[] = [];
    for await (const sample of sink.samples(message.startTime, message.endTime)) {
      try {
        if (generation !== runtimeContext.requestedGeneration) throw new DOMException("Project changed", "AbortError");
        const channels: ArrayBuffer[] = [];
        for (let planeIndex = 0; planeIndex < sample.numberOfChannels; planeIndex++) {
          const buffer = new ArrayBuffer(sample.allocationSize({ planeIndex, format: "f32-planar" }));
          sample.copyTo(buffer, { planeIndex, format: "f32-planar" });
          channels.push(buffer);
          transfers.push(buffer);
        }
        chunks.push({
          timestamp: sample.timestamp,
          duration: sample.duration,
          sampleRate: sample.sampleRate,
          channels,
        });
      } finally {
        sample.close();
      }
    }
    runtimeContext.send({ type: "audio-preview-data", requestId: message.requestId, chunks }, transfers);
  } finally {
    if (release()) runtimeContext.sendMediaBufferState();
  }
}

export async function createMediaThumbnail(
  runtimeContext: Pick<
    WorkerContext,
    | "mediaBuffer"
    | "assertThumbnailRequestActive"
    | "getTimelineThumbnailBlob"
    | "createImageBitmap"
    | "sendThumbnailBitmap"
    | "imageRuntimes"
    | "mediaRuntimes"
    | "audioWaveformCache"
    | "send"
    | "getWaveformMediaRuntime"
    | "audioWaveformPeakCount"
    | "accumulateAudioWaveformPeaks"
    | "sendMediaBufferState"
  >,
  message: Extract<EngineRequest, { type: "media-thumbnail" }>,
) {
  const release = runtimeContext.mediaBuffer.retain(message.assetId);
  try {
    runtimeContext.assertThumbnailRequestActive(message.requestId);
    if (message.timeline) {
      const blob = await runtimeContext.getTimelineThumbnailBlob(
        message.assetId,
        message.time,
        message.timeline.width,
        message.timeline.height,
        true,
        message.requestId,
      );
      runtimeContext.assertThumbnailRequestActive(message.requestId);
      const bitmap = await runtimeContext.createImageBitmap(blob);
      runtimeContext.sendThumbnailBitmap(message.requestId, bitmap);
      return;
    }
    const image = runtimeContext.imageRuntimes.get(message.assetId);
    if (image) {
      const bitmap = await runtimeContext.createImageBitmap(image.bitmap);
      runtimeContext.sendThumbnailBitmap(message.requestId, bitmap);
      return;
    }
    const runtime = runtimeContext.mediaRuntimes.get(message.assetId);
    if (!runtime) throw new Error("メディアを読み込んでからサムネイルを生成してください");
    if (runtime.videoSink) {
      // Share the bounded WebP cache with timeline thumbnails. Quantizing hover
      // previews to 10 fps avoids repeating seek/decode work for near-identical
      // frames when an item leaves and re-enters the viewport.
      const time = Math.round(Math.max(0, Math.min(message.time, Math.max(0, runtime.duration - 0.001))) * 10) / 10;
      const blob = await runtimeContext.getTimelineThumbnailBlob(
        message.assetId,
        time,
        160,
        90,
        false,
        message.requestId,
      );
      runtimeContext.assertThumbnailRequestActive(message.requestId);
      const bitmap = await runtimeContext.createImageBitmap(blob);
      runtimeContext.sendThumbnailBitmap(message.requestId, bitmap);
      return;
    }
    if (runtime.audioSink) {
      const cached = runtimeContext.audioWaveformCache.get(message.assetId);
      if (cached) {
        runtimeContext.send({ type: "media-thumbnail", requestId: message.requestId, peaks: cached });
        return;
      }
      const waveformRuntime = await runtimeContext.getWaveformMediaRuntime(message.assetId);
      if (!waveformRuntime.audioSink) throw new Error("音声波形を生成できるトラックがありません");
      const peakCount = runtimeContext.audioWaveformPeakCount(waveformRuntime.duration);
      const peaks = Array.from({ length: peakCount }, () => 0);
      let decodedFrames = 0;
      for await (const sample of waveformRuntime.audioSink.samples()) {
        try {
          runtimeContext.assertThumbnailRequestActive(message.requestId);
          if (!sample.numberOfFrames) continue;
          const data = new Float32Array(
            sample.allocationSize({ planeIndex: 0, format: "f32" }) / Float32Array.BYTES_PER_ELEMENT,
          );
          sample.copyTo(data, { planeIndex: 0, format: "f32" });
          decodedFrames += sample.numberOfFrames;
          runtimeContext.accumulateAudioWaveformPeaks(
            peaks,
            waveformRuntime.duration,
            data,
            sample.numberOfFrames,
            sample.numberOfChannels,
            sample.sampleRate,
            sample.timestamp,
          );
        } finally {
          sample.close();
        }
      }
      if (!decodedFrames) throw new Error("音声波形を取得できませんでした");
      runtimeContext.assertThumbnailRequestActive(message.requestId);
      runtimeContext.audioWaveformCache.delete(message.assetId);
      runtimeContext.audioWaveformCache.set(message.assetId, peaks);
      while (
        [...runtimeContext.audioWaveformCache.values()].reduce((bytes, entry) => bytes + entry.length * 8, 0) >
        8 * 1024 * 1024
      )
        runtimeContext.audioWaveformCache.delete(runtimeContext.audioWaveformCache.keys().next().value!);
      runtimeContext.send({ type: "media-thumbnail", requestId: message.requestId, peaks });
      return;
    }
    throw new Error("サムネイルを生成できるトラックがありません");
  } finally {
    if (release()) runtimeContext.sendMediaBufferState();
  }
}

export async function getTimelineThumbnailBlob(
  runtimeContext: Pick<
    WorkerContext,
    | "mediaBuffer"
    | "imageRuntimes"
    | "hydrateImage"
    | "bufferedAssets"
    | "mediaRuntimes"
    | "getThumbnailMediaRuntime"
    | "timelineThumbnailAssetRevisions"
    | "timelineThumbnailCache"
    | "encodeTimelineThumbnail"
    | "timelineThumbnailCacheBytes"
    | "trimTimelineThumbnailCache"
    | "sendMediaBufferState"
  >,
  assetId: string,
  requestedTime: number,
  requestedWidth: number,
  requestedHeight: number,
  dedicatedVideoRuntime = false,
  requestId?: string,
) {
  const release = runtimeContext.mediaBuffer.retain(assetId);
  try {
    let image = runtimeContext.imageRuntimes.get(assetId);
    if (
      !image &&
      runtimeContext.bufferedAssets.get(assetId)?.kind === "image" &&
      !runtimeContext.bufferedAssets.get(assetId)?.svg
    ) {
      await runtimeContext.hydrateImage(assetId);
      image = runtimeContext.imageRuntimes.get(assetId);
    }
    const runtime = image
      ? undefined
      : dedicatedVideoRuntime
        ? await runtimeContext.getThumbnailMediaRuntime(assetId)
        : runtimeContext.mediaRuntimes.get(assetId);
    if (!image && !runtime?.videoSink) throw new Error("タイムライン用サムネイルを生成できる映像がありません");
    const time = image ? 0 : Math.max(0, Math.min(requestedTime, Math.max(0, (runtime?.duration ?? 0) - 0.001)));
    const width = Math.max(1, Math.min(512, Math.round(requestedWidth)));
    const height = Math.max(1, Math.min(256, Math.round(requestedHeight)));
    const revision = runtimeContext.timelineThumbnailAssetRevisions.get(assetId) ?? 0;
    const key = `${assetId}:${revision}:${time.toFixed(6)}:${width}x${height}`;
    const cached = runtimeContext.timelineThumbnailCache.get(key);
    if (cached) {
      runtimeContext.timelineThumbnailCache.delete(key);
      runtimeContext.timelineThumbnailCache.set(key, cached);
      return cached.blob;
    }
    const blob = await runtimeContext.encodeTimelineThumbnail(image?.bitmap, runtime, time, width, height, requestId);
    if ((runtimeContext.timelineThumbnailAssetRevisions.get(assetId) ?? 0) === revision) {
      runtimeContext.timelineThumbnailCache.set(key, { assetId, blob });
      runtimeContext.timelineThumbnailCacheBytes += blob.size;
      runtimeContext.trimTimelineThumbnailCache();
    }
    return blob;
  } finally {
    if (release()) runtimeContext.sendMediaBufferState();
  }
}

export function assertThumbnailRequestActive(
  runtimeContext: Pick<WorkerContext, "canceledThumbnailRequests">,
  requestId: string,
) {
  if (runtimeContext.canceledThumbnailRequests.has(requestId))
    throw new DOMException("Thumbnail canceled", "AbortError");
}

export function sendThumbnailBitmap(
  runtimeContext: Pick<WorkerContext, "canceledThumbnailRequests" | "send">,
  requestId: string,
  bitmap: ImageBitmap,
) {
  if (runtimeContext.canceledThumbnailRequests.has(requestId)) {
    bitmap.close();
    throw new DOMException("Thumbnail canceled", "AbortError");
  }
  runtimeContext.send({ type: "media-thumbnail", requestId, bitmap }, [bitmap]);
}

export async function encodeTimelineThumbnail(
  runtimeContext: Pick<
    WorkerContext,
    "assertThumbnailRequestActive" | "OffscreenCanvas" | "TIMELINE_THUMBNAIL_WEBP_QUALITY"
  >,
  image: ImageBitmap | undefined,
  runtime: MediaRuntime | undefined,
  time: number,
  width: number,
  height: number,
  requestId?: string,
) {
  let raster: ImageBitmap | VideoFrame | undefined = image;
  let sample: Awaited<ReturnType<VideoSampleSink["getSample"]>> | null = null;
  try {
    if (!raster && runtime?.videoSink) {
      let requestedSampleError: unknown;
      try {
        sample = await runtime.videoSink.getSample(time);
      } catch (error) {
        requestedSampleError = error;
      }
      if (requestId) runtimeContext.assertThumbnailRequestActive(requestId);
      if (!sample) {
        try {
          const samples = runtime.videoSink.samples();
          const first = await samples.next();
          sample = first.done ? null : first.value;
          await samples.return(undefined);
        } catch (error) {
          throw requestedSampleError ?? error;
        }
        if (requestId) runtimeContext.assertThumbnailRequestActive(requestId);
      }
      if (!sample) {
        if (requestedSampleError) throw requestedSampleError;
        throw new Error("動画フレームを取得できませんでした");
      }
      raster = sample.toVideoFrame();
    }
    if (!raster) throw new Error("タイムライン用サムネイルを生成できませんでした");
    if (requestId) runtimeContext.assertThumbnailRequestActive(requestId);
    const sourceWidth = raster instanceof VideoFrame ? raster.displayWidth : raster.width;
    const sourceHeight = raster instanceof VideoFrame ? raster.displayHeight : raster.height;
    const canvas = new runtimeContext.OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("タイムライン用OffscreenCanvasを作成できませんでした");
    const scale = Math.max(width / Math.max(1, sourceWidth), height / Math.max(1, sourceHeight));
    const targetWidth = sourceWidth * scale;
    const targetHeight = sourceHeight * scale;
    context.drawImage(raster, (width - targetWidth) / 2, (height - targetHeight) / 2, targetWidth, targetHeight);
    if (requestId) runtimeContext.assertThumbnailRequestActive(requestId);
    const blob = await canvas.convertToBlob({
      type: "image/webp",
      quality: runtimeContext.TIMELINE_THUMBNAIL_WEBP_QUALITY,
    });
    if (requestId) runtimeContext.assertThumbnailRequestActive(requestId);
    if (blob.type !== "image/webp") throw new Error("WebPエンコーダーを利用できません");
    return blob;
  } finally {
    if (raster instanceof VideoFrame) raster.close();
    sample?.close();
  }
}

export function trimTimelineThumbnailCache(
  runtimeContext: Pick<
    WorkerContext,
    "timelineThumbnailCache" | "timelineThumbnailCacheBytes" | "TIMELINE_THUMBNAIL_CACHE_MAX_BYTES"
  >,
) {
  while (
    runtimeContext.timelineThumbnailCacheBytes > runtimeContext.TIMELINE_THUMBNAIL_CACHE_MAX_BYTES &&
    runtimeContext.timelineThumbnailCache.size
  ) {
    const oldestKey = runtimeContext.timelineThumbnailCache.keys().next().value!;
    const oldest = runtimeContext.timelineThumbnailCache.get(oldestKey)!;
    runtimeContext.timelineThumbnailCacheBytes -= oldest.blob.size;
    runtimeContext.timelineThumbnailCache.delete(oldestKey);
  }
}

export function evictTimelineThumbnails(
  runtimeContext: Pick<
    WorkerContext,
    "timelineThumbnailAssetRevisions" | "timelineThumbnailCacheBytes" | "timelineThumbnailCache"
  >,
  assetId: string,
) {
  runtimeContext.timelineThumbnailAssetRevisions.set(
    assetId,
    (runtimeContext.timelineThumbnailAssetRevisions.get(assetId) ?? 0) + 1,
  );
  for (const [key, entry] of runtimeContext.timelineThumbnailCache) {
    if (entry.assetId !== assetId) continue;
    runtimeContext.timelineThumbnailCacheBytes -= entry.blob.size;
    runtimeContext.timelineThumbnailCache.delete(key);
  }
}

export async function createHdrPreviewBitmap(
  runtimeContext: Pick<
    WorkerContext,
    "ImageData" | "THREE" | "linearHdrToByte" | "OffscreenCanvas" | "createImageBitmap"
  >,
  texture: THREE.DataTexture,
) {
  const image = texture.image as { data: ArrayLike<number>; width: number; height: number };
  const { data, width, height } = image;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const channels = Math.max(1, Math.floor(data.length / Math.max(1, width * height)));
  const read = (index: number) => {
    const value = Number(data[index] ?? 0);
    if (texture.type === runtimeContext.THREE.HalfFloatType) return runtimeContext.THREE.DataUtils.fromHalfFloat(value);
    if (texture.type === runtimeContext.THREE.UnsignedByteType) return value / 255;
    return value;
  };
  for (let pixel = 0; pixel < width * height; pixel++) {
    const source = pixel * channels;
    const target = pixel * 4;
    pixels[target] = runtimeContext.linearHdrToByte(read(source));
    pixels[target + 1] = runtimeContext.linearHdrToByte(read(source + Math.min(1, channels - 1)));
    pixels[target + 2] = runtimeContext.linearHdrToByte(read(source + Math.min(2, channels - 1)));
    pixels[target + 3] =
      channels > 3 ? Math.round(runtimeContext.THREE.MathUtils.clamp(read(source + 3), 0, 1) * 255) : 255;
  }
  const canvas = new runtimeContext.OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("HDR画像変換用のOffscreenCanvas 2Dコンテキストを作成できません");
  context.putImageData(new runtimeContext.ImageData(pixels, width, height), 0, 0);
  return runtimeContext.createImageBitmap(canvas);
}

export function linearHdrToByte(runtimeContext: Pick<WorkerContext, "THREE">, value: number) {
  const linear = Math.max(0, Number.isFinite(value) ? value : 0);
  const mapped = runtimeContext.THREE.MathUtils.clamp(
    (linear * (2.51 * linear + 0.03)) / (linear * (2.43 * linear + 0.59) + 0.14),
    0,
    1,
  );
  const srgb = mapped <= 0.0031308 ? mapped * 12.92 : 1.055 * mapped ** (1 / 2.4) - 0.055;
  return Math.round(runtimeContext.THREE.MathUtils.clamp(srgb, 0, 1) * 255);
}

export async function hydrateImage(
  runtimeContext: Pick<
    WorkerContext,
    | "fullResolutionImages"
    | "imageRuntimes"
    | "removeImageSurface"
    | "imageSurfaces"
    | "mediaBuffer"
    | "publishAssetNow"
    | "bufferedAssets"
    | "removeModelSurface"
    | "modelSurfaces"
    | "modelRuntimes"
    | "width"
    | "height"
    | "dpr"
    | "sceneSettings"
    | "decodeRasterImage"
    | "EXRLoader"
    | "RGBELoader"
    | "fitImageSize"
    | "createHdrPreviewBitmap"
    | "graphics"
  >,
  assetId: string,
  publish: AssetPublication = runtimeContext.publishAssetNow,
) {
  const fullResolution = runtimeContext.fullResolutionImages;
  const previous = runtimeContext.imageRuntimes.get(assetId);
  if (publish === runtimeContext.publishAssetNow && previous && previous.fullResolution !== fullResolution) {
    for (const [clipId, surface] of runtimeContext.imageSurfaces)
      if (surface.assetId === assetId) runtimeContext.removeImageSurface(clipId);
    runtimeContext.imageRuntimes.delete(assetId);
    runtimeContext.mediaBuffer.releaseInstance(assetId, "three-image");
  }
  const registration = runtimeContext.bufferedAssets.get(assetId);
  if (!registration) throw new Error("画像の登録情報がありません");
  if (publish === runtimeContext.publishAssetNow) {
    for (const [clipId, surface] of runtimeContext.modelSurfaces)
      if (surface.assetId === assetId) runtimeContext.removeModelSurface(clipId);
    runtimeContext.modelRuntimes.delete(assetId);
    runtimeContext.mediaBuffer.releaseInstance(assetId, "three-svg");
  }
  const extension = registration.source.name.split(".").pop()?.toLowerCase();
  const runtime = await runtimeContext.mediaBuffer.instantiate<ImageRuntime>(
    assetId,
    "three-image",
    async (workerSource) => {
      let bitmap: ImageBitmap;
      let bitmapFlipY = true;
      let sourceTexture: THREE.Texture | undefined;
      let originalWidth = 1,
        originalHeight = 1;
      const maxSide = fullResolution
        ? Infinity
        : Math.max(
            512,
            Math.min(
              2048,
              Math.max(runtimeContext.width, runtimeContext.height) *
                runtimeContext.dpr *
                runtimeContext.sceneSettings.renderer.previewScale,
            ),
          );
      if (extension === "hdr" || extension === "exr") {
        const bytes = await workerSource.readAll();
        sourceTexture =
          extension === "hdr"
            ? new runtimeContext.RGBELoader().createDataTexture(bytes.buffer)
            : new runtimeContext.EXRLoader().createDataTexture(bytes.buffer);
        const image = sourceTexture.image as { data: any; width: number; height: number };
        originalWidth = image.width;
        originalHeight = image.height;
        const fitted = runtimeContext.fitImageSize(image.width, image.height, maxSide);
        if (fitted.width !== image.width || fitted.height !== image.height) {
          const channels = image.data.length / (image.width * image.height);
          const reduced = new image.data.constructor(fitted.width * fitted.height * channels);
          for (let y = 0; y < fitted.height; y++)
            for (let x = 0; x < fitted.width; x++) {
              const from =
                (Math.floor((y * image.height) / fitted.height) * image.width +
                  Math.floor((x * image.width) / fitted.width)) *
                channels;
              for (let c = 0; c < channels; c++) reduced[(y * fitted.width + x) * channels + c] = image.data[from + c];
            }
          sourceTexture.image = { data: reduced, width: fitted.width, height: fitted.height };
        }
        bitmap = await runtimeContext.createHdrPreviewBitmap(sourceTexture as THREE.DataTexture);
        bitmapFlipY = sourceTexture.flipY;
      } else {
        const decoded = await runtimeContext.decodeRasterImage(workerSource.blob, maxSide);
        bitmap = decoded.bitmap;
        originalWidth = decoded.width;
        originalHeight = decoded.height;
      }

      return {
        fullResolution,
        bitmap,
        bitmapFlipY,
        sourceTexture,
        textures: new Map(),
        width: originalWidth,
        height: originalHeight,
        codec: extension?.toUpperCase() || registration.source.type || "image",
      };
    },
    (value) => {
      for (const texture of value.textures.values()) texture.dispose();
      value.textures.clear();
      value.bitmap.close();
      value.sourceTexture?.dispose();
    },
  );
  publish(() => {
    if (runtimeContext.mediaBuffer.getInstance(assetId, "three-image") !== runtime) return;
    runtimeContext.imageRuntimes.set(assetId, runtime);
    runtimeContext.graphics?.invalidateTextures();
    runtimeContext.graphics?.applySettings(runtimeContext.sceneSettings);
  });
  return {
    duration: 0,
    width: runtime.width,
    height: runtime.height,
    codec: runtime.codec,
    sourceProfile: runtimeContext.mediaBuffer.open(assetId).profile,
  };
}

export async function inspectImage(
  runtimeContext: Pick<
    WorkerContext,
    "mediaBuffer" | "bufferedAssets" | "hydrateImage" | "hydrateSvgImage" | "send" | "reconcileMediaBuffer"
  >,
  message: Extract<EngineRequest, { type: "inspect-image" }>,
) {
  await runtimeContext.mediaBuffer.load(message.assetId, message.source, message.file);
  runtimeContext.bufferedAssets.set(message.assetId, { kind: "image", source: message.source, svg: message.svg });
  const info = message.svg
    ? await runtimeContext.hydrateSvgImage(message.assetId, message.svg)
    : await runtimeContext.hydrateImage(message.assetId);
  runtimeContext.send({ type: "media-info", requestId: message.requestId, ...info });
  runtimeContext.reconcileMediaBuffer();
}

export async function hydrateSvgImage(
  runtimeContext: Pick<
    WorkerContext,
    | "removeImageSurface"
    | "imageSurfaces"
    | "imageRuntimes"
    | "mediaBuffer"
    | "publishAssetNow"
    | "THREE"
    | "combineSvgMeshParts"
    | "disposeModelRuntime"
    | "modelRuntimes"
    | "sceneSettings"
    | "graphics"
  >,
  assetId: string,
  svg: SvgAssetSpec,
  publish: AssetPublication = runtimeContext.publishAssetNow,
) {
  if (publish === runtimeContext.publishAssetNow) {
    for (const [clipId, surface] of runtimeContext.imageSurfaces)
      if (surface.assetId === assetId) runtimeContext.removeImageSurface(clipId);
    runtimeContext.imageRuntimes.delete(assetId);
    runtimeContext.mediaBuffer.releaseInstance(assetId, "three-image");
  }
  const runtime = await runtimeContext.mediaBuffer.instantiate<ModelRuntime>(
    assetId,
    "three-svg",
    async () => {
      const scene = new runtimeContext.THREE.Group();
      scene.name = `svg:${assetId}`;
      const parts = [...svg.meshes].sort((a, b) => a.renderOrder - b.renderOrder);
      const combined = runtimeContext.combineSvgMeshParts(parts);
      const geometry = new runtimeContext.THREE.BufferGeometry();
      geometry.setAttribute("position", new runtimeContext.THREE.Float32BufferAttribute(combined.positions, 3));
      geometry.setIndex(combined.indices);
      for (const group of combined.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      const materials = parts.map((spec) => {
        const material = new runtimeContext.THREE.MeshBasicMaterial({
          color: spec.color,
          opacity: spec.opacity,
          // A single transparent queue preserves SVG fill/stroke painter order,
          // including opaque parts adjacent to translucent parts.
          transparent: true,
          depthTest: true,
          depthWrite: true,
          side: runtimeContext.THREE.DoubleSide,
          toneMapped: false,
        });
        material.userData.gfxBaseOpacity = spec.opacity;
        material.userData.gfxBaseColor = spec.color;
        material.userData.gfxSvgMaterial = true;
        material.forceSinglePass = true;
        return material;
      });
      const mesh = new runtimeContext.THREE.Mesh(geometry, materials);
      mesh.name = `svg-parts:${assetId}`;
      mesh.renderOrder = 0;
      scene.add(mesh);
      return { scene, animations: [], boneNames: [], duration: 0 };
    },
    runtimeContext.disposeModelRuntime,
  );
  publish(() => {
    if (runtimeContext.mediaBuffer.getInstance(assetId, "three-svg") === runtime)
      runtimeContext.modelRuntimes.set(assetId, runtime);
  });
  runtimeContext.graphics?.applySettings(runtimeContext.sceneSettings);
  return {
    duration: 0,
    width: svg.width,
    height: svg.height,
    codec: "SVG",
    sourceProfile: runtimeContext.mediaBuffer.open(assetId).profile,
  };
}

export async function hydrateModel(
  runtimeContext: Pick<
    WorkerContext,
    | "GLTFLoader"
    | "THREE"
    | "collectModelBoneNames"
    | "disposeModelRuntime"
    | "mediaBuffer"
    | "modelRuntimes"
    | "publishAssetNow"
  >,
  assetId: string,
  publish: AssetPublication = runtimeContext.publishAssetNow,
) {
  const runtime = await runtimeContext.mediaBuffer.instantiate<ModelRuntime>(
    assetId,
    "three-gltf",
    async (workerSource) => {
      const bytes = await workerSource.readAll();
      const first = bytes.find((value) => value > 0x20);
      const source: string | ArrayBuffer = first === 0x7b ? new TextDecoder().decode(bytes) : bytes.buffer;
      const gltf = await new runtimeContext.GLTFLoader().parseAsync(source, "");
      gltf.animations.forEach((animation, index) => {
        if (!animation.name) animation.name = `Animation ${index + 1}`;
      });
      const scene = gltf.scene;
      scene.updateMatrixWorld(true);
      const bounds = new runtimeContext.THREE.Box3().setFromObject(scene);
      if (!bounds.isEmpty()) {
        const center = bounds.getCenter(new runtimeContext.THREE.Vector3());
        const size = bounds.getSize(new runtimeContext.THREE.Vector3());
        const normalization = 3 / Math.max(0.001, size.x, size.y, size.z);
        scene.position.sub(center);
        scene.scale.setScalar(normalization);
        scene.updateMatrixWorld(true);
      }
      return {
        scene,
        animations: gltf.animations,
        boneNames: runtimeContext.collectModelBoneNames(scene),
        duration: gltf.animations.reduce((maximum, animation) => Math.max(maximum, animation.duration), 0),
      };
    },
    runtimeContext.disposeModelRuntime,
  );
  publish(() => {
    if (runtimeContext.mediaBuffer.getInstance(assetId, "three-gltf") === runtime)
      runtimeContext.modelRuntimes.set(assetId, runtime);
  });
  return {
    duration: runtime.duration || 5,
    codec: "glTF 2.0",
    animationNames: runtime.animations.map((animation, index) => animation.name || `Animation ${index + 1}`),
    boneNames: runtime.boneNames,
    sourceProfile: runtimeContext.mediaBuffer.open(assetId).profile,
  };
}

export async function inspectModel(
  runtimeContext: Pick<
    WorkerContext,
    "mediaBuffer" | "bufferedAssets" | "hydrateModel" | "send" | "reconcileMediaBuffer"
  >,
  message: Extract<EngineRequest, { type: "inspect-model" }>,
) {
  await runtimeContext.mediaBuffer.load(message.assetId, message.source, message.file);
  runtimeContext.bufferedAssets.set(message.assetId, { kind: "model", source: message.source });
  const info = await runtimeContext.hydrateModel(message.assetId);
  runtimeContext.send({ type: "media-info", requestId: message.requestId, ...info });
  runtimeContext.reconcileMediaBuffer();
}
