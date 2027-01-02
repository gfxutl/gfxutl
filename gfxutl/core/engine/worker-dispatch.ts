import type { EngineRequest, EngineResponse } from "../protocol/engine-protocol";

import type { WorkerContext } from "./worker-context";
export async function handleMessage(
  runtimeContext: Pick<
    WorkerContext,
    | "requestedGeneration"
    | "canceledExports"
    | "initialize"
    | "exportMediaFiles"
    | "resetProjectResources"
    | "releaseLocalFonts"
    | "replaceCanvas"
    | "graphics"
    | "sceneSettings"
    | "send"
    | "cacheStatus"
    | "lastTimelineTime"
    | "playbackActive"
    | "previewFps"
    | "render"
    | "width"
    | "height"
    | "dpr"
    | "encoder"
    | "setupEncoder"
    | "invalidatePreviewCache"
    | "flushAssetPublications"
    | "applySceneSettingsPatch"
    | "previewFocusClipId"
    | "previewView"
    | "performance"
    | "frameTiming"
    | "appliedPreviewRenderRevision"
    | "frameTimingLastSubmitMs"
    | "previewPerformance"
    | "lastRendererStatsAt"
    | "adaptivePreviewQuality"
    | "latestGpuMs"
    | "mediaBuffer"
    | "sendMediaBufferState"
    | "gpuTimingPending"
    | "lastGpuTimingAt"
    | "projectGeneration"
    | "applyTimelineSnapshot"
    | "preloadTimelineObjects"
    | "messageQueue"
    | "applyTimelinePatch"
    | "reconcileMediaBuffer"
    | "scheduleStoppedPreview"
    | "loadRequestedMediaBufferAsset"
    | "inspectMedia"
    | "releaseMedia"
    | "inspectImage"
    | "inspectModel"
    | "decodeAudioPreview"
    | "createMediaThumbnail"
    | "exportVideo"
    | "exportStill"
    | "ramPreviewEnabled"
    | "requestedPreviewMaxBytes"
    | "rebalanceMemory"
    | "resetPreviewDecoder"
    | "cachedPreviewSurface"
    | "sceneCore"
    | "standaloneObjects"
    | "registerLocalFont"
    | "registerLocalFontVariation"
    | "transformHandleClipId"
    | "timelineRoots"
    | "timelineRevision"
    | "transformHandles"
    | "cameraHandlesVisible"
    | "cameraHandles"
    | "evaluateSceneSettingsAtTime"
    | "textCaretState"
    | "syncTextCaret"
    | "pickSceneObject"
    | "pluginRuntime"
    | "deferPreviewFrameRelease"
    | "canceledThumbnailRequests"
  >,
  message: EngineRequest,
) {
  if (
    message.type !== "init" &&
    message.type !== "project-reset" &&
    message.generation !== undefined &&
    message.generation !== runtimeContext.requestedGeneration
  )
    return;
  let renderCompletion: Omit<Extract<EngineResponse, { type: "render-complete" }>, "type" | "sequence"> | undefined;
  try {
    if (message.type === "export-cancel") runtimeContext.canceledExports.add(message.requestId);
    if (message.type === "init") await runtimeContext.initialize(message);
    if (message.type === "export-media-register") runtimeContext.exportMediaFiles.set(message.assetId, message);
    if (message.type === "project-reset")
      await runtimeContext.resetProjectResources(message.generation ?? runtimeContext.requestedGeneration);
    if (message.type === "font-release") runtimeContext.releaseLocalFonts(message.fontIds);
    if (message.type === "attach-canvas") {
      await runtimeContext.replaceCanvas(message.canvas, message.width, message.height, message.dpr);
      if (!runtimeContext.graphics) throw new Error("Three.js scene is not initialized");
      runtimeContext.send({
        type: "ready",
        backend: runtimeContext.graphics.backend,
        mediaBunnyReady: true,
        cameraProjection: runtimeContext.sceneSettings.camera.projection,
      });
      runtimeContext.cacheStatus(true);
      await runtimeContext.render(
        runtimeContext.lastTimelineTime,
        true,
        runtimeContext.playbackActive ? "playback" : "realtime",
        runtimeContext.previewFps,
      );
    }
    if (message.type === "resize" && runtimeContext.graphics) {
      runtimeContext.width = Math.max(1, message.width);
      runtimeContext.height = Math.max(1, message.height);
      runtimeContext.dpr = message.dpr;
      runtimeContext.graphics.resize(runtimeContext.width, runtimeContext.height, runtimeContext.dpr);
      runtimeContext.encoder?.close();
      runtimeContext.setupEncoder();
      runtimeContext.invalidatePreviewCache();
      runtimeContext.cacheStatus(true);
      await runtimeContext.render(
        runtimeContext.lastTimelineTime,
        false,
        runtimeContext.playbackActive ? "playback" : "realtime",
        runtimeContext.previewFps,
      );
    }
    if (message.type === "render") {
      runtimeContext.flushAssetPublications();
      if (message.sceneSettingsPatch) runtimeContext.applySceneSettingsPatch(message.sceneSettingsPatch);
      runtimeContext.previewFocusClipId = message.focusClipId;
      runtimeContext.previewView = message.previewView;
      const startedAt = runtimeContext.performance.now();
      const queueMs =
        message.requestedAt === undefined
          ? 0
          : Math.max(0, runtimeContext.performance.timeOrigin + startedAt - message.requestedAt);
      runtimeContext.frameTiming = {
        frame: Math.floor(message.time * message.fps + 1e-6),
        queueMs,
        sceneMs: 0,
        decodeMs: 0,
        pluginMs: 0,
        submitMs: 0,
        totalMs: 0,
        cacheHit: false,
      };
      try {
        renderCompletion = await runtimeContext.render(
          message.time,
          message.cache,
          message.mode,
          message.fps,
          runtimeContext.previewFocusClipId,
          message.revision ?? runtimeContext.appliedPreviewRenderRevision,
        );
        runtimeContext.frameTiming.totalMs = queueMs + runtimeContext.performance.now() - startedAt;
        runtimeContext.frameTimingLastSubmitMs = runtimeContext.frameTiming.submitMs;
        runtimeContext.previewPerformance.record(runtimeContext.frameTiming);
        const now = runtimeContext.performance.now();
        if (runtimeContext.graphics && now - runtimeContext.lastRendererStatsAt >= 500) {
          runtimeContext.lastRendererStatsAt = now;
          renderCompletion = {
            ...renderCompletion,
            rendererStats: {
              ...runtimeContext.graphics.rendererInfo,
              frameMs: runtimeContext.frameTiming.submitMs,
              preview: {
                ...runtimeContext.previewPerformance.snapshot(),
                skippedFrames: message.skippedFrames ?? 0,
                lastFrame: runtimeContext.frameTiming.frame,
                scale: runtimeContext.adaptivePreviewQuality.scale,
                ...(runtimeContext.latestGpuMs === undefined ? {} : { gpuMs: runtimeContext.latestGpuMs }),
              },
            },
          };
          runtimeContext.sendMediaBufferState(runtimeContext.mediaBuffer.reconcile());
        }
        // Optional backend timestamp queries resolve asynchronously; never fence
        // CPU frame timing on a GPU readback.
        if (
          runtimeContext.graphics &&
          now - runtimeContext.lastGpuTimingAt >= 500 &&
          !runtimeContext.gpuTimingPending &&
          (runtimeContext.graphics.renderer.backend as unknown as { trackTimestamp?: boolean }).trackTimestamp
        ) {
          runtimeContext.gpuTimingPending = true;
          runtimeContext.lastGpuTimingAt = now;
          const renderer = runtimeContext.graphics.renderer;
          const generation = runtimeContext.projectGeneration;
          void renderer
            .resolveTimestampsAsync("render")
            .then((ms) => {
              if (runtimeContext.graphics?.renderer === renderer && generation === runtimeContext.projectGeneration)
                runtimeContext.latestGpuMs = ms;
            })
            .catch(() => {
              runtimeContext.latestGpuMs = undefined;
            })
            .finally(() => {
              runtimeContext.gpuTimingPending = false;
            });
        }
      } finally {
        runtimeContext.frameTiming = undefined;
      }
    }
    if (message.type === "timeline-sync") {
      runtimeContext.applyTimelineSnapshot(message.snapshot);
      if (!runtimeContext.playbackActive && !runtimeContext.messageQueue.some((queued) => queued.type === "render"))
        await runtimeContext.preloadTimelineObjects();
    }
    if (message.type === "timeline-patch") {
      runtimeContext.applyTimelinePatch(message.patch);
      if (!runtimeContext.playbackActive && !runtimeContext.messageQueue.some((queued) => queued.type === "render"))
        await runtimeContext.preloadTimelineObjects();
    }
    if (message.type === "media-buffer-ready") {
      runtimeContext.flushAssetPublications();
      runtimeContext.reconcileMediaBuffer();
      if (!runtimeContext.playbackActive) runtimeContext.scheduleStoppedPreview();
    }
    if (message.type === "media-buffer-plan")
      runtimeContext.sendMediaBufferState(runtimeContext.mediaBuffer.setGraph(message.graph));
    if (message.type === "media-buffer-load") await runtimeContext.loadRequestedMediaBufferAsset(message);
    if (message.type === "inspect-media") await runtimeContext.inspectMedia(message);
    if (message.type === "release-media") runtimeContext.releaseMedia(message.assetId);
    if (message.type === "inspect-image") await runtimeContext.inspectImage(message);
    if (message.type === "inspect-model") await runtimeContext.inspectModel(message);
    if (message.type === "decode-audio-preview") await runtimeContext.decodeAudioPreview(message);
    if (message.type === "media-thumbnail") await runtimeContext.createMediaThumbnail(message);
    if (message.type === "export") await runtimeContext.exportVideo(message);
    if (message.type === "export-still") await runtimeContext.exportStill(message);
    if (message.type === "preview-cache-settings") {
      runtimeContext.ramPreviewEnabled = message.enabled;
      runtimeContext.requestedPreviewMaxBytes = Math.max(0, message.maxBytes);
      runtimeContext.rebalanceMemory();
      if (!runtimeContext.ramPreviewEnabled) {
        try {
          runtimeContext.encoder?.close();
        } catch {
          /* Encoder may already be closed. */
        }
        runtimeContext.encoder = null;
        runtimeContext.resetPreviewDecoder();
        runtimeContext.invalidatePreviewCache();
        if (runtimeContext.cachedPreviewSurface) runtimeContext.cachedPreviewSurface.mesh.visible = false;
      } else if (!runtimeContext.encoder) runtimeContext.setupEncoder();
      runtimeContext.cacheStatus(true);
      await runtimeContext.render(runtimeContext.lastTimelineTime, false, "realtime", runtimeContext.previewFps);
    }
    if (message.type === "geometry-upsert") {
      if (!runtimeContext.sceneCore) throw new Error("Three.js scene is not initialized");
      runtimeContext.standaloneObjects.set(message.object.id, message.object);
      await runtimeContext.sceneCore.upsert(message.object);
      runtimeContext.send({ type: "geometry-ready", id: message.object.id });
      runtimeContext.graphics?.render();
    }
    if (message.type === "geometry-remove") {
      runtimeContext.standaloneObjects.delete(message.id);
      runtimeContext.sceneCore?.remove(message.id);
      runtimeContext.graphics?.render();
    }
    if (message.type === "font-register") {
      await runtimeContext.registerLocalFont(message.fontId, message.buffer);
      runtimeContext.send({ type: "font-ready", fontId: message.fontId });
    }
    if (message.type === "font-variation-register") {
      await runtimeContext.registerLocalFontVariation(message.fontId, message.sourceFontId, message.variations);
      runtimeContext.send({ type: "font-ready", fontId: message.fontId });
    }
    if (message.type === "inspector-camera" && runtimeContext.graphics) {
      runtimeContext.graphics.moveInspectorCamera(message.operation, message.deltaX, message.deltaY);
      if (!runtimeContext.playbackActive) runtimeContext.graphics.render("inspector");
    }
    if (message.type === "transform-handles" && runtimeContext.graphics) {
      runtimeContext.transformHandleClipId = message.clipId;
      runtimeContext.transformHandles?.sync(
        message.clipId && runtimeContext.previewView === "camera" && !runtimeContext.playbackActive
          ? runtimeContext.timelineRoots.get(message.clipId)
          : undefined,
        runtimeContext.graphics.previewCamera,
        runtimeContext.height,
        `${runtimeContext.timelineRevision}:${runtimeContext.lastTimelineTime}`,
      );
      if (!runtimeContext.playbackActive && !runtimeContext.messageQueue.some((queued) => queued.type === "render"))
        runtimeContext.graphics.render(runtimeContext.previewView);
    }
    if (message.type === "camera-handles" && runtimeContext.graphics) {
      runtimeContext.cameraHandlesVisible = message.visible;
      runtimeContext.cameraHandles?.sync(
        runtimeContext.graphics.camera,
        runtimeContext.graphics.previewCamera,
        runtimeContext.height,
        runtimeContext.previewView === "inspector",
        runtimeContext.cameraHandlesVisible,
      );
      if (
        !runtimeContext.playbackActive &&
        runtimeContext.previewView === "inspector" &&
        !runtimeContext.messageQueue.some((queued) => queued.type === "render")
      )
        runtimeContext.graphics.render("inspector");
    }
    if (message.type === "camera-handle-drag" && runtimeContext.graphics) {
      let transform;
      if (message.phase === "start") {
        const evaluatedCamera = runtimeContext.evaluateSceneSettingsAtTime(
          runtimeContext.sceneSettings,
          runtimeContext.lastTimelineTime,
        ).camera;
        runtimeContext.cameraHandles?.beginDrag(
          message.handle,
          message.ndcX,
          message.ndcY,
          evaluatedCamera,
          runtimeContext.graphics.previewCamera,
        );
      } else {
        transform = runtimeContext.cameraHandles?.dragTo(
          message.ndcX,
          message.ndcY,
          runtimeContext.graphics.previewCamera,
        );
        if (message.phase === "end") runtimeContext.cameraHandles?.endDrag();
      }
      runtimeContext.send({ type: "camera-handle-drag-result", requestId: message.requestId, transform });
    }
    if (message.type === "text-caret") {
      runtimeContext.textCaretState = message.clipId ? message : undefined;
      runtimeContext.syncTextCaret();
      if (!runtimeContext.playbackActive && !runtimeContext.messageQueue.some((queued) => queued.type === "render"))
        runtimeContext.graphics?.render(runtimeContext.previewView);
    }
    if (message.type === "pick")
      runtimeContext.send({
        type: "pick-result",
        requestId: message.requestId,
        ...runtimeContext.pickSceneObject(message.ndcX, message.ndcY),
      });
    if (message.type === "plugin-load") {
      const plugin = await runtimeContext.pluginRuntime.load(message.plugin);
      runtimeContext.send({ type: "plugin-state", requestId: message.requestId, plugin });
    }
    if (message.type === "plugin-unload") await runtimeContext.pluginRuntime.unload(message.pluginId);
    if (message.type === "clear-cache") {
      runtimeContext.resetPreviewDecoder();
      runtimeContext.invalidatePreviewCache();
      if (runtimeContext.cachedPreviewSurface) {
        if (runtimeContext.cachedPreviewSurface.frame)
          runtimeContext.deferPreviewFrameRelease([runtimeContext.cachedPreviewSurface.frame]);
        runtimeContext.cachedPreviewSurface.texture.dispose();
        runtimeContext.cachedPreviewSurface.mesh.geometry.dispose();
        runtimeContext.cachedPreviewSurface.mesh.material.dispose();
        runtimeContext.cachedPreviewSurface.mesh.removeFromParent();
        runtimeContext.cachedPreviewSurface = null;
      }
      runtimeContext.cacheStatus(true);
    }
  } catch (error) {
    const canceledThumbnail =
      message.type === "media-thumbnail" &&
      runtimeContext.canceledThumbnailRequests.has(message.requestId) &&
      error instanceof DOMException &&
      error.name === "AbortError";
    if (!canceledThumbnail)
      runtimeContext.send({
        type: "error",
        engineUnavailable: message.type === "init" || message.type === "attach-canvas",
        requestId: "requestId" in message ? message.requestId : undefined,
        message: error instanceof Error ? error.message : String(error || "Worker処理に失敗しました"),
      });
    if (message.type === "media-buffer-load" || message.type === "media-buffer-plan")
      runtimeContext.sendMediaBufferState();
  } finally {
    if (message.type === "media-thumbnail") runtimeContext.canceledThumbnailRequests.delete(message.requestId);
    if (message.type === "render" && message.sequence !== 0)
      runtimeContext.send({ type: "render-complete", sequence: message.sequence, ...renderCompletion });
  }
}

export function scheduleStoppedPreview(
  runtimeContext: Pick<
    WorkerContext,
    | "stoppedPreviewScheduled"
    | "playbackActive"
    | "messageQueue"
    | "lastTimelineTime"
    | "previewFps"
    | "previewView"
    | "previewFocusClipId"
    | "projectGeneration"
    | "enqueueMessage"
    | "worker"
  >,
) {
  if (runtimeContext.stoppedPreviewScheduled) return;
  runtimeContext.stoppedPreviewScheduled = true;
  runtimeContext.worker.setTimeout(() => {
    runtimeContext.stoppedPreviewScheduled = false;
    if (runtimeContext.playbackActive || runtimeContext.messageQueue.some((message) => message.type === "render"))
      return;
    runtimeContext.enqueueMessage({
      type: "render",
      sequence: 0,
      time: runtimeContext.lastTimelineTime,
      cache: false,
      mode: "realtime",
      fps: runtimeContext.previewFps,
      previewView: runtimeContext.previewView,
      focusClipId: runtimeContext.previewFocusClipId,
      generation: runtimeContext.projectGeneration,
    });
  }, 0);
}

export async function drainMessages(
  runtimeContext: Pick<
    WorkerContext,
    "drainingMessages" | "activeQueuedMessage" | "messageQueue" | "handleMessage" | "drainMessages" | "worker"
  >,
) {
  runtimeContext.drainingMessages = true;
  while (runtimeContext.messageQueue.length) {
    runtimeContext.activeQueuedMessage = runtimeContext.messageQueue.shift()!;
    await runtimeContext.handleMessage(runtimeContext.activeQueuedMessage);
    runtimeContext.activeQueuedMessage = undefined;
  }
  runtimeContext.drainingMessages = false;
  if (runtimeContext.messageQueue.length)
    runtimeContext.worker.setTimeout(() => {
      if (!runtimeContext.drainingMessages) void runtimeContext.drainMessages();
    }, 0);
}

export function runBackground(
  runtimeContext: Pick<WorkerContext, "handleMessage" | "backgroundOperations">,
  message: EngineRequest,
) {
  const operation = runtimeContext.handleMessage(message);
  runtimeContext.backgroundOperations.add(operation);
  void operation.finally(() => runtimeContext.backgroundOperations.delete(operation));
  return operation;
}

export function enqueueMessage(
  runtimeContext: Pick<
    WorkerContext,
    | "requestedGeneration"
    | "previewRenderRevision"
    | "appliedPreviewRenderRevision"
    | "canceledThumbnailRequests"
    | "timelineThumbnailLane"
    | "audioWaveformLane"
    | "activeQueuedMessage"
    | "messageQueue"
    | "drainMessages"
    | "drainingMessages"
    | "exportWriteBridge"
    | "canceledExports"
    | "projectGeneration"
    | "exclusiveMediaOperation"
    | "mediaRuntimes"
    | "runBackground"
  >,
  message: EngineRequest,
) {
  if (message.type === "project-reset") {
    runtimeContext.requestedGeneration = message.generation ?? runtimeContext.requestedGeneration + 1;
    runtimeContext.previewRenderRevision = 0;
    runtimeContext.appliedPreviewRenderRevision = 0;
    const cancel = (queued: Extract<EngineRequest, { type: "media-thumbnail" }>) =>
      runtimeContext.canceledThumbnailRequests.add(queued.requestId);
    runtimeContext.timelineThumbnailLane.cancelAll(cancel);
    runtimeContext.audioWaveformLane.cancelAll(cancel);
    if (runtimeContext.activeQueuedMessage?.type === "media-thumbnail") cancel(runtimeContext.activeQueuedMessage);
    const initialization = runtimeContext.messageQueue.filter(
      (queued) => queued.type === "init" || queued.type === "attach-canvas",
    );
    runtimeContext.messageQueue.splice(0, runtimeContext.messageQueue.length, ...initialization, message);
    if (!runtimeContext.drainingMessages) void runtimeContext.drainMessages();
    return;
  }
  if (message.type === "render-intent") {
    // This signal must bypass the serialized decode/render queue.
    if (message.generation === undefined || message.generation === runtimeContext.requestedGeneration)
      runtimeContext.previewRenderRevision = Math.max(runtimeContext.previewRenderRevision, message.revision);
    return;
  }
  if (message.type === "export-write-ack") {
    runtimeContext.exportWriteBridge?.ack(message.sequence, message.error);
    return;
  }
  if (message.type === "export-cancel") {
    runtimeContext.canceledExports.add(message.requestId);
    runtimeContext.exportWriteBridge?.abort();
    return;
  }
  if (message.type === "cancel-request") {
    const index = runtimeContext.messageQueue.findIndex(
      (queued) => "requestId" in queued && queued.requestId === message.requestId,
    );
    if (index >= 0) runtimeContext.messageQueue.splice(index, 1);
    const removedTimeline = runtimeContext.timelineThumbnailLane.remove(
      (queued) => queued.requestId === message.requestId,
    );
    const removedAudio = runtimeContext.audioWaveformLane.remove((queued) => queued.requestId === message.requestId);
    const active =
      runtimeContext.timelineThumbnailLane.hasActive((queued) => queued.requestId === message.requestId) ||
      runtimeContext.audioWaveformLane.hasActive((queued) => queued.requestId === message.requestId) ||
      (runtimeContext.activeQueuedMessage &&
        "requestId" in runtimeContext.activeQueuedMessage &&
        runtimeContext.activeQueuedMessage.requestId === message.requestId);
    if (active) runtimeContext.canceledThumbnailRequests.add(message.requestId);
    else if (removedTimeline || removedAudio || index >= 0)
      runtimeContext.canceledThumbnailRequests.delete(message.requestId);
    return;
  }
  if (
    message.generation !== undefined &&
    message.generation !== runtimeContext.projectGeneration &&
    message.type !== "init"
  ) {
    runtimeContext.messageQueue.push(message);
    if (!runtimeContext.drainingMessages) void runtimeContext.drainMessages();
    return;
  }
  if (
    runtimeContext.exclusiveMediaOperation &&
    (message.type === "media-thumbnail" || message.type === "decode-audio-preview")
  ) {
    runtimeContext.messageQueue.push(message);
    return;
  }
  if (message.type === "media-thumbnail" && message.timeline) {
    runtimeContext.timelineThumbnailLane.enqueue(message);
    return;
  }
  if (
    message.type === "media-thumbnail" &&
    runtimeContext.mediaRuntimes.get(message.assetId)?.audioSink &&
    !runtimeContext.mediaRuntimes.get(message.assetId)?.videoSink
  ) {
    runtimeContext.audioWaveformLane.enqueue(message);
    return;
  }
  if (message.type === "decode-audio-preview") {
    // Audio and video have independent MediaBunny sinks. Let audio buffering run
    // concurrently so a 750 ms audio window never blocks the visual frame queue.
    void runtimeContext.runBackground(message);
    return;
  }
  if (message.type === "render") {
    for (let index = runtimeContext.messageQueue.length - 1; index >= 0; index--) {
      if (
        runtimeContext.messageQueue[index].type === "render" &&
        (runtimeContext.messageQueue[index] as Extract<EngineRequest, { type: "render" }>).sequence === 0
      )
        runtimeContext.messageQueue.splice(index, 1);
    }
    if (message.mode === "playback") {
      const index = runtimeContext.messageQueue.findIndex(
        (queued) => queued.type !== "timeline-sync" && queued.type !== "timeline-patch",
      );
      runtimeContext.messageQueue.splice(index < 0 ? runtimeContext.messageQueue.length : index, 0, message);
    } else {
      const firstBackgroundTask = runtimeContext.messageQueue.findIndex(
        (queued) =>
          queued.type === "media-thumbnail" ||
          queued.type === "inspect-media" ||
          queued.type === "inspect-image" ||
          queued.type === "inspect-model",
      );
      runtimeContext.messageQueue.splice(
        firstBackgroundTask < 0 ? runtimeContext.messageQueue.length : firstBackgroundTask,
        0,
        message,
      );
    }
  } else if (message.type === "media-buffer-plan") {
    for (let index = runtimeContext.messageQueue.length - 1; index >= 0; index--) {
      if (runtimeContext.messageQueue[index].type === "media-buffer-plan") runtimeContext.messageQueue.splice(index, 1);
    }
    const firstBackgroundTask = runtimeContext.messageQueue.findIndex(
      (queued) =>
        queued.type === "media-thumbnail" ||
        queued.type === "inspect-media" ||
        queued.type === "inspect-image" ||
        queued.type === "inspect-model",
    );
    runtimeContext.messageQueue.splice(
      firstBackgroundTask < 0 ? runtimeContext.messageQueue.length : firstBackgroundTask,
      0,
      message,
    );
  } else if (message.type === "media-buffer-load") {
    const firstBackgroundTask = runtimeContext.messageQueue.findIndex((queued) => queued.type === "media-thumbnail");
    runtimeContext.messageQueue.splice(
      firstBackgroundTask < 0 ? runtimeContext.messageQueue.length : firstBackgroundTask,
      0,
      message,
    );
  } else if (message.type === "resize" || message.type === "preview-cache-settings") {
    // Drag-resizing and number inputs can outpace GPU reconfiguration. Only the
    // newest pending value is observable, so stale queued values have no value.
    for (let index = runtimeContext.messageQueue.length - 1; index >= 0; index--) {
      if (runtimeContext.messageQueue[index].type === message.type) runtimeContext.messageQueue.splice(index, 1);
    }
    runtimeContext.messageQueue.push(message);
  } else if (
    message.type === "text-caret" ||
    message.type === "pick" ||
    message.type === "transform-handles" ||
    message.type === "camera-handles" ||
    message.type === "camera-handle-drag" ||
    message.type === "inspector-camera"
  ) {
    const firstBackgroundTask = runtimeContext.messageQueue.findIndex(
      (queued) =>
        queued.type === "media-thumbnail" ||
        queued.type === "inspect-media" ||
        queued.type === "inspect-image" ||
        queued.type === "inspect-model",
    );
    runtimeContext.messageQueue.splice(
      firstBackgroundTask < 0 ? runtimeContext.messageQueue.length : firstBackgroundTask,
      0,
      message,
    );
  } else {
    runtimeContext.messageQueue.push(message);
  }
  if (!runtimeContext.drainingMessages) void runtimeContext.drainMessages();
}
