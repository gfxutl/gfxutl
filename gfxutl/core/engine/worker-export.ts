import { ExportAudioCursor } from "./export-audio-dsp";

import * as THREE from "three/webgpu";

import { AudioSampleSource } from "mediabunny";
import type { EngineRequest, RenderClip, SceneSettings } from "../protocol/engine-protocol";

import { createRenderPipeline } from "./three-renderer-core";

import type { WorkerContext } from "./worker-context";
export function createExportTarget(
  runtimeContext: Pick<WorkerContext, "exportWriteBridge" | "send" | "ExportWriteBridge" | "StreamTarget">,
  requestId: string,
  target: "media" | "init",
) {
  runtimeContext.exportWriteBridge ??= new runtimeContext.ExportWriteBridge(
    (sequence, outputTarget, data, position) => {
      runtimeContext.send({ type: "export-write", requestId, sequence, target: outputTarget, data, position }, [
        data.buffer,
      ]);
    },
  );
  return new runtimeContext.StreamTarget(
    new WritableStream({
      write: (chunk) => runtimeContext.exportWriteBridge!.write(target, chunk.data, chunk.position),
    }),
    { chunked: true, chunkSize: 1024 * 1024 },
  );
}

export async function prepareExportAssets(
  runtimeContext: Pick<
    WorkerContext,
    | "standaloneObjects"
    | "collectExportAssetIds"
    | "exportAssetSignature"
    | "mediaBuffer"
    | "exportMediaFiles"
    | "bufferedAssets"
    | "hydrateBufferedAsset"
    | "graphics"
  >,
  clips: RenderClip[],
  settings: SceneSettings,
  time: number,
) {
  const active = clips.filter((clip) => time >= clip.start && time < clip.start + clip.duration);
  const ids = runtimeContext.collectExportAssetIds(active, settings, runtimeContext.standaloneObjects.values());
  const signature = ids.slice().sort().join("\0");
  if (signature === runtimeContext.exportAssetSignature) return;
  runtimeContext.exportAssetSignature = signature;
  runtimeContext.mediaBuffer.setGraph({
    revision: 0,
    roots: ids,
    nodes: ids.map((assetId, priority) => ({
      assetId,
      size: 1,
      active: true,
      priority,
      occurrences: 1,
      timelineTime: time,
    })),
    edges: [],
  });
  for (const id of ids) {
    if (runtimeContext.mediaBuffer.has(id)) continue;
    const registration = runtimeContext.exportMediaFiles.get(id);
    if (!registration) throw new Error(`書き出し素材 ${id} がありません`);
    await runtimeContext.mediaBuffer.load(id, registration.source, registration.file, registration.initFile);
    runtimeContext.bufferedAssets.set(id, {
      kind: registration.kind === "image" ? "image" : registration.kind === "model" ? "model" : "media",
      source: registration.source,
      svg: registration.svg,
    });
    await runtimeContext.hydrateBufferedAsset(id);
  }
  runtimeContext.mediaBuffer.reconcile();
  runtimeContext.graphics?.applySettings(settings);
}

export async function* exportAudioSamples(
  runtimeContext: Pick<
    WorkerContext,
    "exportMediaFiles" | "MEDIA_READ_CACHE_BYTES" | "BlobSource" | "createMediaInput" | "AudioSampleSink"
  >,
  assetId: string,
  start: number,
  end: number,
) {
  const registration = runtimeContext.exportMediaFiles.get(assetId);
  if (!registration) return;
  const { input, initInput } = runtimeContext.createMediaInput({
    mediaSource: new runtimeContext.BlobSource(registration.file, {
      maxCacheSize: runtimeContext.MEDIA_READ_CACHE_BYTES,
    }),
    initMediaSource: registration.initFile
      ? new runtimeContext.BlobSource(registration.initFile, { maxCacheSize: runtimeContext.MEDIA_READ_CACHE_BYTES })
      : undefined,
  });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (track) yield* new runtimeContext.AudioSampleSink(track).samples(start, end);
  } finally {
    input.dispose();
    initInput?.dispose();
  }
}

export function applyExportFrameSettings(
  runtimeContext: Pick<WorkerContext, "toneMappingFrom" | "shadowTypeFrom" | "THREE">,
  renderer: THREE.WebGPURenderer,
  camera: THREE.OrthographicCamera | THREE.PerspectiveCamera,
  settings: SceneSettings,
  width: number,
  height: number,
) {
  renderer.setClearColor(
    settings.background.color,
    settings.renderer.transparentBackground ? settings.background.alpha : 1,
  );
  renderer.toneMapping = runtimeContext.toneMappingFrom(settings.renderer.toneMapping);
  renderer.toneMappingExposure = Math.max(0, settings.renderer.exposure);
  renderer.shadowMap.enabled = settings.renderer.shadows;
  renderer.shadowMap.type = runtimeContext.shadowTypeFrom(settings.renderer.shadowType);
  camera.position.set(...settings.camera.position);
  camera.up.set(0, 1, 0);
  camera.lookAt(...settings.camera.target);
  camera.near = Math.max(0.0001, settings.camera.near);
  camera.far = Math.max(camera.near + 0.001, settings.camera.far);
  camera.zoom = Math.max(0.001, settings.camera.zoom);
  if (camera instanceof runtimeContext.THREE.OrthographicCamera) {
    const halfHeight = Math.max(0.001, settings.camera.orthographicHeight) / 2;
    const aspect = Math.max(1, width) / Math.max(1, height);
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
  } else if (camera instanceof runtimeContext.THREE.PerspectiveCamera) {
    camera.aspect = Math.max(1, width) / Math.max(1, height);
    camera.fov = runtimeContext.THREE.MathUtils.clamp(settings.camera.fov, 1, 179);
  }
  camera.updateProjectionMatrix();
}

export async function createExportAudioCursors(
  runtimeContext: Pick<WorkerContext, "mediaRuntimes" | "exportMediaFiles" | "playbackSpeed" | "exportAudioSamples">,
  message: Extract<EngineRequest, { type: "export" }>,
  duration: number,
) {
  const cursors: ExportAudioCursor[] = [];
  const exportStart = message.settings.startTime;
  const exportEnd = exportStart + duration;
  for (const clip of message.clips) {
    if (!clip.assetId) continue;
    const runtime = runtimeContext.mediaRuntimes.get(clip.assetId);
    const sink = runtime?.audioSink;
    const registration = runtimeContext.exportMediaFiles.get(clip.assetId);
    if (
      !sink &&
      (!registration ||
        registration.hasAudio === false ||
        registration.kind === "image" ||
        registration.kind === "model")
    )
      continue;
    const timelineStart = Math.max(exportStart, clip.start);
    const timelineEnd = Math.min(exportEnd, clip.start + clip.duration);
    if (timelineEnd <= timelineStart || clip.volume <= -60) continue;
    const maximumKeyedSpeed = Math.max(
      clip.speed,
      ...clip.keyframes.filter((keyframe) => keyframe.property === "speed").map((keyframe) => keyframe.value),
    );
    const speed = runtimeContext.playbackSpeed(maximumKeyedSpeed);
    const sourceStart = Math.max(0, clip.offset);
    const sourceEnd = Math.min(
      runtime?.duration ?? Infinity,
      Math.max(sourceStart, clip.offset + (timelineEnd - clip.start) * speed),
    );
    cursors.push({
      clip,
      iterator: registration
        ? runtimeContext.exportAudioSamples(clip.assetId, sourceStart, sourceEnd)
        : sink!.samples(sourceStart, sourceEnd),
      sample: null,
      planes: [],
      outputStart: timelineStart - exportStart,
      outputEnd: timelineEnd - exportStart,
      done: false,
      processedLeft: 0,
      processedRight: 0,
    });
  }
  return cursors;
}

export function exportHasAudio(
  runtimeContext: Pick<WorkerContext, "mediaRuntimes" | "exportMediaFiles">,
  message: Extract<EngineRequest, { type: "export" }>,
  duration: number,
) {
  const exportStart = message.settings.startTime;
  const exportEnd = exportStart + duration;
  return message.clips.some(
    (clip) =>
      clip.assetId &&
      clip.volume > -60 &&
      clip.start < exportEnd &&
      clip.start + clip.duration > exportStart &&
      Boolean(
        runtimeContext.mediaRuntimes.get(clip.assetId)?.audioSink ||
        (runtimeContext.exportMediaFiles.get(clip.assetId)?.hasAudio ??
          runtimeContext.exportMediaFiles.get(clip.assetId)?.kind === "audio"),
      ),
  );
}

export async function encodeExportAudio(
  runtimeContext: Pick<
    WorkerContext,
    | "createExportAudioCursors"
    | "canceledExports"
    | "worker"
    | "exportVideoTime"
    | "evaluateClipAtTime"
    | "playbackSpeed"
    | "clipSourceTime"
    | "advanceExportAudioCursor"
    | "processExportAudio"
    | "clipTransitionGain"
    | "AudioSample"
  >,
  source: AudioSampleSource,
  message: Extract<EngineRequest, { type: "export" }>,
  duration: number,
) {
  const sampleRate = 48_000;
  const blockSize = 1024;
  const channelCount = message.audioChannels === "mono" ? 1 : 2;
  const cursors = await runtimeContext.createExportAudioCursors(message, duration);
  try {
    for (let blockStartFrame = 0; blockStartFrame < Math.ceil(duration * sampleRate); blockStartFrame += blockSize) {
      if (runtimeContext.canceledExports.has(message.requestId))
        throw new DOMException("Export canceled", "AbortError");
      for (const cursor of cursors) {
        if (cursor.iterator && blockStartFrame / sampleRate >= cursor.outputEnd && !cursor.released) {
          cursor.sample?.close();
          cursor.sample = null;
          cursor.planes = [];
          cursor.dsp = undefined;
          await cursor.iterator.return();
          cursor.done = true;
          cursor.released = true;
        }
      }
      while (blockStartFrame / sampleRate > runtimeContext.exportVideoTime + 0.5) {
        if (runtimeContext.canceledExports.has(message.requestId))
          throw new DOMException("Export canceled", "AbortError");
        await new Promise<void>((resolve) => runtimeContext.worker.setTimeout(resolve, 0));
      }
      const frames = Math.min(blockSize, Math.ceil(duration * sampleRate) - blockStartFrame);
      const mixed = new Float32Array(frames * channelCount);
      for (let frame = 0; frame < frames; frame++) {
        const outputTime = (blockStartFrame + frame) / sampleRate;
        for (const cursor of cursors) {
          if (outputTime < cursor.outputStart || outputTime >= cursor.outputEnd) continue;
          const timelineTime = message.settings.startTime + outputTime;
          const animatedClip = runtimeContext.evaluateClipAtTime(cursor.clip, timelineTime);
          const speed = runtimeContext.playbackSpeed(animatedClip.speed);
          const sourceTime = runtimeContext.clipSourceTime({ ...cursor.clip, speed: speed * 100 }, timelineTime);
          await runtimeContext.advanceExportAudioCursor(cursor, sourceTime);
          const sample = cursor.sample;
          if (
            !sample ||
            sourceTime < sample.timestamp ||
            sourceTime >= sample.timestamp + sample.duration ||
            !cursor.planes.length
          )
            continue;
          const sampleFrame = Math.min(
            sample.numberOfFrames - 1,
            Math.max(0, Math.floor((sourceTime - sample.timestamp) * sample.sampleRate)),
          );
          const monoOrLeft = cursor.planes[0]?.[sampleFrame] ?? 0;
          const right = cursor.planes[Math.min(1, cursor.planes.length - 1)]?.[sampleFrame] ?? monoOrLeft;
          runtimeContext.processExportAudio(cursor, monoOrLeft, right, timelineTime, sampleRate);
          const processedLeft = cursor.processedLeft;
          const processedRight = cursor.processedRight;
          const localTime = Math.max(0, timelineTime - animatedClip.start);
          const transition = runtimeContext.clipTransitionGain(animatedClip, localTime);
          const volume = animatedClip.volume <= -60 ? 0 : Math.min(4, 10 ** (animatedClip.volume / 20)) * transition;
          if (channelCount === 1) {
            mixed[frame] += (processedLeft + processedRight) * 0.5 * volume;
          } else {
            const pan = Math.max(-1, Math.min(1, animatedClip.pan / 100));
            const leftGain = Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * volume;
            const rightGain = Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * volume;
            mixed[frame * 2] += processedLeft * leftGain;
            mixed[frame * 2 + 1] += processedRight * rightGain;
          }
        }
        for (let channel = 0; channel < channelCount; channel++) {
          const index = frame * channelCount + channel;
          mixed[index] = Math.max(-1, Math.min(1, mixed[index]));
        }
      }
      const sample = new runtimeContext.AudioSample({
        data: mixed,
        format: "f32",
        numberOfChannels: channelCount,
        sampleRate,
        timestamp: blockStartFrame / sampleRate,
      });
      try {
        await source.add(sample);
      } finally {
        sample.close();
      }
    }
  } finally {
    for (const cursor of cursors) {
      cursor.sample?.close();
      await cursor.iterator.return();
    }
    source.close();
  }
}

export async function exportVideo(
  runtimeContext: Pick<
    WorkerContext,
    | "graphics"
    | "exportMediaFiles"
    | "MEDIA_READ_CACHE_BYTES"
    | "BlobSource"
    | "createMediaInput"
    | "fullResolutionImages"
    | "setEffectResolutionLimit"
    | "exportAssetSignature"
    | "prepareExportAssets"
    | "OffscreenCanvas"
    | "evaluateSceneSettingsAtTime"
    | "THREE"
    | "enableExternalVideoTextures"
    | "applyExportFrameSettings"
    | "createRenderPipeline"
    | "renderPipelineSettingsSignature"
    | "createExportTarget"
    | "WebMOutputFormat"
    | "CmafOutputFormat"
    | "MovOutputFormat"
    | "Mp4OutputFormat"
    | "Output"
    | "Quality"
    | "CanvasSource"
    | "AudioSampleSource"
    | "exportHasAudio"
    | "closeVideoSampleCursors"
    | "exportVideoTime"
    | "encodeExportAudio"
    | "canceledExports"
    | "evaluateClipsAtTime"
    | "createRenderFrameIndex"
    | "updateTimelineSceneObjects"
    | "updateImageSurfaces"
    | "updateModelSurfaces"
    | "updateParticleSurfaces"
    | "updateVideoSurfaces"
    | "applyTimelineHierarchy"
    | "pluginRuntime"
    | "reportedVideoClips"
    | "send"
    | "exportWriteBridge"
    | "sceneSettings"
    | "lastTimelineTime"
    | "previewFps"
    | "render"
  >,
  message: Extract<EngineRequest, { type: "export" }>,
) {
  if (!runtimeContext.graphics) throw new Error("レンダーエンジンの準備が完了していません");
  const exportWidth = Math.max(2, Math.min(7680, Math.floor(message.settings.width / 2) * 2));
  const exportHeight = Math.max(2, Math.min(4320, Math.floor(message.settings.height / 2) * 2));
  const fps = Math.max(1, Math.min(120, message.settings.fps));
  const duration = Math.max(1 / fps, message.duration);
  const totalFrames = Math.ceil(duration * fps);
  // Old project documents may not have audio metadata. Probe tracks sequentially,
  // without retaining decoders or hydrating every future visual asset.
  for (const clip of message.clips) {
    if (
      !clip.assetId ||
      clip.volume <= -60 ||
      clip.start >= message.settings.startTime + duration ||
      clip.start + clip.duration <= message.settings.startTime
    )
      continue;
    const registration = runtimeContext.exportMediaFiles.get(clip.assetId);
    if (
      !registration ||
      registration.hasAudio !== undefined ||
      registration.kind === "image" ||
      registration.kind === "model"
    )
      continue;
    const { input, initInput } = runtimeContext.createMediaInput({
      mediaSource: new runtimeContext.BlobSource(registration.file, {
        maxCacheSize: runtimeContext.MEDIA_READ_CACHE_BYTES,
      }),
      initMediaSource: registration.initFile
        ? new runtimeContext.BlobSource(registration.initFile, { maxCacheSize: runtimeContext.MEDIA_READ_CACHE_BYTES })
        : undefined,
    });
    try {
      registration.hasAudio = Boolean(await input.getPrimaryAudioTrack());
    } finally {
      input.dispose();
      initInput?.dispose();
    }
  }
  runtimeContext.fullResolutionImages = true;
  runtimeContext.setEffectResolutionLimit(Infinity);
  runtimeContext.exportAssetSignature = "";
  await runtimeContext.prepareExportAssets(message.clips, message.sceneSettings, message.settings.startTime);
  const exportCanvas = new runtimeContext.OffscreenCanvas(exportWidth, exportHeight);
  const initialSettings = runtimeContext.evaluateSceneSettingsAtTime(message.sceneSettings, message.settings.startTime);
  runtimeContext.graphics.applySettings(initialSettings);
  const exportRenderer = new runtimeContext.THREE.WebGPURenderer({
    canvas: exportCanvas,
    antialias: initialSettings.renderer.antialias,
    samples: initialSettings.renderer.samples,
    alpha: initialSettings.renderer.transparentBackground,
    outputBufferType:
      initialSettings.renderer.outputBuffer === "float16"
        ? runtimeContext.THREE.HalfFloatType
        : runtimeContext.THREE.UnsignedByteType,
  });
  exportRenderer.setPixelRatio(1);
  exportRenderer.setSize(exportWidth, exportHeight, false);
  exportRenderer.outputColorSpace = runtimeContext.THREE.SRGBColorSpace;
  await exportRenderer.init();
  runtimeContext.enableExternalVideoTextures(exportRenderer);
  let exportCamera = runtimeContext.graphics.createCameraForSize(exportWidth, exportHeight);
  runtimeContext.applyExportFrameSettings(exportRenderer, exportCamera, initialSettings, exportWidth, exportHeight);
  await exportRenderer.compileAsync(runtimeContext.graphics.scene, exportCamera);
  let exportPipeline = initialSettings.renderer.postProcessing
    ? runtimeContext.createRenderPipeline(exportRenderer, runtimeContext.graphics.scene, exportCamera, initialSettings)
    : null;
  let pipelineSignature = runtimeContext.renderPipelineSettingsSignature(initialSettings);

  const target = runtimeContext.createExportTarget(message.requestId, "media");
  const initTarget =
    message.settings.format === "cmaf" ? runtimeContext.createExportTarget(message.requestId, "init") : undefined;
  const format =
    message.settings.format === "mp4"
      ? new runtimeContext.Mp4OutputFormat({ fastStart: false })
      : message.settings.format === "mov"
        ? new runtimeContext.MovOutputFormat({ fastStart: false })
        : message.settings.format === "cmaf"
          ? new runtimeContext.CmafOutputFormat()
          : new runtimeContext.WebMOutputFormat();
  const output = new runtimeContext.Output({ format, target, ...(initTarget ? { initTarget } : {}) });
  const source = new runtimeContext.CanvasSource(exportCanvas, {
    codec: message.settings.videoCodec,
    quality: new runtimeContext.Quality({
      bitrate: Math.max(250_000, Math.min(100_000_000, message.settings.bitrate)),
    }),
    keyFrameInterval: 2,
    hardwareAcceleration: "no-preference",
    latencyMode: "quality",
  });
  output.addVideoTrack(source, { frameRate: fps, maximumPacketCount: totalFrames });
  const audioSource =
    message.settings.audioCodec === "none" || !runtimeContext.exportHasAudio(message, duration)
      ? null
      : new runtimeContext.AudioSampleSource({
          codec: message.settings.audioCodec,
          quality: new runtimeContext.Quality({
            bitrate: Math.max(32_000, Math.min(512_000, message.settings.audioBitrate)),
          }),
          transform: { numberOfChannels: message.audioChannels === "mono" ? 1 : 2, sampleRate: 48_000 },
        });
  if (audioSource) output.addAudioTrack(audioSource);

  let audioPromise: Promise<void> | null = null;
  try {
    // Export must start its own sequential decode session, independent of the
    // preview playhead. Re-seeking from a key frame for every output frame also
    // repeatedly creates and tears down decoders for the same GOP.
    runtimeContext.closeVideoSampleCursors();
    await output.start();
    runtimeContext.exportVideoTime = 0;
    audioPromise = audioSource ? runtimeContext.encodeExportAudio(audioSource, message, duration) : null;
    // Observe failures immediately while video is being encoded. The original
    // promise is still awaited below so an audio failure fails the export.
    void audioPromise?.catch(() => undefined);
    const frameDuration = 1 / fps;
    for (let frame = 0; frame < totalFrames; frame++) {
      if (runtimeContext.canceledExports.has(message.requestId))
        throw new DOMException("Export canceled", "AbortError");
      const time = frame / fps;
      runtimeContext.exportVideoTime = time;
      const timelineTime = message.settings.startTime + time;
      const frameSettings = runtimeContext.evaluateSceneSettingsAtTime(message.sceneSettings, timelineTime);
      runtimeContext.graphics.applySettings(frameSettings);
      const projectionChanged =
        exportCamera.userData.projection !== frameSettings.camera.projection &&
        exportCamera instanceof runtimeContext.THREE.PerspectiveCamera !==
          (frameSettings.camera.projection === "perspective");
      if (projectionChanged) exportCamera = runtimeContext.graphics.createCameraForSize(exportWidth, exportHeight);
      runtimeContext.applyExportFrameSettings(exportRenderer, exportCamera, frameSettings, exportWidth, exportHeight);
      const nextPipelineSignature = runtimeContext.renderPipelineSettingsSignature(frameSettings);
      if (nextPipelineSignature !== pipelineSignature) {
        exportPipeline?.dispose();
        exportPipeline = frameSettings.renderer.postProcessing
          ? runtimeContext.createRenderPipeline(
              exportRenderer,
              runtimeContext.graphics.scene,
              exportCamera,
              frameSettings,
            )
          : null;
        pipelineSignature = nextPipelineSignature;
      }
      exportPipeline?.updateSettings(frameSettings);
      const frameClips = runtimeContext.evaluateClipsAtTime(message.clips, timelineTime);
      await runtimeContext.prepareExportAssets(frameClips, frameSettings, timelineTime);
      const frameIndex = runtimeContext.createRenderFrameIndex(frameClips, timelineTime);
      await runtimeContext.updateTimelineSceneObjects(frameIndex);
      runtimeContext.updateImageSurfaces(frameIndex);
      runtimeContext.updateModelSurfaces(timelineTime, frameIndex);
      runtimeContext.updateParticleSurfaces(timelineTime, frameIndex, exportRenderer);
      const { retiredFrames, readyClipIds, samplesToClose } = await runtimeContext.updateVideoSurfaces(
        timelineTime,
        frameIndex,
        "export",
      );
      try {
        runtimeContext.applyTimelineHierarchy(frameIndex.activeClips);
        await runtimeContext.pluginRuntime.runFrame(
          { time: timelineTime, fps, mode: "export" },
          { renderer: exportRenderer, scene: runtimeContext.graphics.scene, camera: exportCamera },
        );
        runtimeContext.graphics.renderCamera(exportRenderer, exportCamera, () => {
          if (exportPipeline) exportPipeline.render();
          else exportRenderer.render(runtimeContext.graphics!.scene, exportCamera);
        });
        // Keep decoded resources alive until the canvas has been captured and
        // accepted by the encoder, including while it applies backpressure.
        await source.add(time, frameDuration, { keyFrame: frame % Math.max(1, Math.round(fps * 2)) === 0 });
      } finally {
        retiredFrames.forEach((retired) => retired.close());
        samplesToClose.forEach((sample) => sample?.close());
      }
      for (const ready of readyClipIds) {
        runtimeContext.reportedVideoClips.add(ready.clipId);
        runtimeContext.send({ type: "video-frame-ready", ...ready });
      }
      if (frame % Math.max(1, Math.round(fps / 4)) === 0 || frame === totalFrames - 1) {
        runtimeContext.send({
          type: "export-progress",
          requestId: message.requestId,
          progress: (frame + 1) / totalFrames,
        });
      }
    }
    source.close();
    runtimeContext.exportVideoTime = duration;
    if (audioPromise) await audioPromise;
    await output.finalize();

    const mimeType =
      message.settings.format === "mov"
        ? "video/quicktime"
        : message.settings.format === "webm"
          ? "video/webm"
          : "video/mp4";
    runtimeContext.send({
      type: "export-complete",
      requestId: message.requestId,
      buffer: new ArrayBuffer(0),
      mimeType,
    });
  } catch (error) {
    // Cancel first to release any backpressure blocking the other track.
    runtimeContext.canceledExports.add(message.requestId);
    if (output.state === "started") await output.cancel();
    await audioPromise?.catch(() => undefined);
    if ((error as DOMException).name === "AbortError") {
      runtimeContext.send({ type: "export-canceled", requestId: message.requestId });
      return;
    }
    throw error;
  } finally {
    runtimeContext.canceledExports.delete(message.requestId);
    runtimeContext.exportWriteBridge?.abort();
    runtimeContext.exportWriteBridge = undefined;
    runtimeContext.fullResolutionImages = false;
    runtimeContext.setEffectResolutionLimit(2048);
    runtimeContext.closeVideoSampleCursors();
    exportPipeline?.dispose();
    await exportRenderer.dispose();
    runtimeContext.graphics.applySettings(runtimeContext.sceneSettings);
    await runtimeContext.render(runtimeContext.lastTimelineTime, false, "realtime", runtimeContext.previewFps);
  }
}

export async function exportStill(
  runtimeContext: Pick<
    WorkerContext,
    | "exclusiveMediaOperation"
    | "assetPreparationLane"
    | "backgroundOperations"
    | "flushAssetPublications"
    | "exportStillFrame"
    | "fullResolutionImages"
    | "setEffectResolutionLimit"
  >,
  message: Extract<EngineRequest, { type: "export-still" }>,
) {
  runtimeContext.exclusiveMediaOperation = true;
  try {
    await runtimeContext.assetPreparationLane.idle();
    await Promise.allSettled([...runtimeContext.backgroundOperations]);
    runtimeContext.flushAssetPublications();
    return await runtimeContext.exportStillFrame(message);
  } finally {
    runtimeContext.exclusiveMediaOperation = false;
    runtimeContext.fullResolutionImages = false;
    runtimeContext.setEffectResolutionLimit(2048);
  }
}

export async function exportStillFrame(
  runtimeContext: Pick<
    WorkerContext,
    | "graphics"
    | "OffscreenCanvas"
    | "evaluateSceneSettingsAtTime"
    | "THREE"
    | "applyExportFrameSettings"
    | "enableExternalVideoTextures"
    | "fullResolutionImages"
    | "setEffectResolutionLimit"
    | "standaloneObjects"
    | "collectExportAssetIds"
    | "hydrateImage"
    | "imageRuntimes"
    | "evaluateClipsAtTime"
    | "createRenderFrameIndex"
    | "updateTimelineSceneObjects"
    | "updateImageSurfaces"
    | "updateModelSurfaces"
    | "updateParticleSurfaces"
    | "updateVideoSurfaces"
    | "applyTimelineHierarchy"
    | "previewFps"
    | "pluginRuntime"
    | "createRenderPipeline"
    | "submittedGpuWork"
    | "send"
    | "sceneSettings"
    | "lastTimelineTime"
    | "render"
  >,
  message: Extract<EngineRequest, { type: "export-still" }>,
) {
  if (!runtimeContext.graphics) throw new Error("レンダーエンジンの準備が完了していません");
  const exportWidth = Math.max(1, Math.min(7680, Math.floor(message.width)));
  const exportHeight = Math.max(1, Math.min(4320, Math.floor(message.height)));
  const exportCanvas = new runtimeContext.OffscreenCanvas(exportWidth, exportHeight);
  const stillSettings = runtimeContext.evaluateSceneSettingsAtTime(message.sceneSettings, message.time);
  runtimeContext.graphics.applySettings(stillSettings);
  const renderer = new runtimeContext.THREE.WebGPURenderer({
    canvas: exportCanvas,
    antialias: stillSettings.renderer.antialias,
    samples: stillSettings.renderer.samples,
    alpha: true,
    outputBufferType:
      stillSettings.renderer.outputBuffer === "float16"
        ? runtimeContext.THREE.HalfFloatType
        : runtimeContext.THREE.UnsignedByteType,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(exportWidth, exportHeight, false);
  renderer.outputColorSpace = runtimeContext.THREE.SRGBColorSpace;
  const camera = runtimeContext.graphics.createCameraForSize(exportWidth, exportHeight);
  runtimeContext.applyExportFrameSettings(renderer, camera, stillSettings, exportWidth, exportHeight);
  let pipeline: ReturnType<typeof createRenderPipeline> | null = null;
  try {
    await renderer.init();
    runtimeContext.enableExternalVideoTextures(renderer);
    runtimeContext.fullResolutionImages = true;
    runtimeContext.setEffectResolutionLimit(Infinity);
    const ids = runtimeContext.collectExportAssetIds(
      message.clips.filter((clip) => message.time >= clip.start && message.time < clip.start + clip.duration),
      stillSettings,
      runtimeContext.standaloneObjects.values(),
    );
    for (const id of ids) if (runtimeContext.imageRuntimes.has(id)) await runtimeContext.hydrateImage(id);
    const clips = runtimeContext.evaluateClipsAtTime(message.clips, message.time);
    const frameIndex = runtimeContext.createRenderFrameIndex(clips, message.time);
    await runtimeContext.updateTimelineSceneObjects(frameIndex);
    runtimeContext.updateImageSurfaces(frameIndex);
    runtimeContext.updateModelSurfaces(message.time, frameIndex);
    runtimeContext.updateParticleSurfaces(message.time, frameIndex, renderer);
    const { retiredFrames, samplesToClose } = await runtimeContext.updateVideoSurfaces(message.time, frameIndex);
    runtimeContext.applyTimelineHierarchy(frameIndex.activeClips);
    await runtimeContext.pluginRuntime.runFrame(
      { time: message.time, fps: runtimeContext.previewFps, mode: "still" },
      { renderer, scene: runtimeContext.graphics.scene, camera },
    );
    await renderer.compileAsync(runtimeContext.graphics.scene, camera);
    pipeline = stillSettings.renderer.postProcessing
      ? runtimeContext.createRenderPipeline(renderer, runtimeContext.graphics.scene, camera, stillSettings)
      : null;
    runtimeContext.graphics.renderCamera(renderer, camera, () => {
      if (pipeline) pipeline.render();
      else renderer.render(runtimeContext.graphics!.scene, camera);
    });
    await runtimeContext.submittedGpuWork(renderer);
    retiredFrames.forEach((frame) => frame.close());
    samplesToClose.forEach((sample) => sample?.close());
    const blob = await exportCanvas.convertToBlob({ type: "image/png" });
    const buffer = await blob.arrayBuffer();
    runtimeContext.send({ type: "export-complete", requestId: message.requestId, buffer, mimeType: "image/png" }, [
      buffer,
    ]);
  } finally {
    pipeline?.dispose();
    await renderer.dispose();
    runtimeContext.fullResolutionImages = false;
    runtimeContext.setEffectResolutionLimit(2048);
    for (const [id, runtime] of [...runtimeContext.imageRuntimes])
      if (runtime.fullResolution) await runtimeContext.hydrateImage(id);
    runtimeContext.graphics.applySettings(runtimeContext.sceneSettings);
    await runtimeContext.render(runtimeContext.lastTimelineTime, false, "realtime", runtimeContext.previewFps);
  }
}
