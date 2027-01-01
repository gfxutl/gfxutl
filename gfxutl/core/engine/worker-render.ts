import { RenderFrameIndex } from "./worker-types";

import { type VideoSample } from "mediabunny";
import type { RenderClip } from "../protocol/engine-protocol";

import type { WorkerContext } from "./worker-context";
export function createRenderFrameIndex(
  runtimeContext: Pick<
    WorkerContext,
    "reusableRenderFrameIndex" | "fullResolutionImages" | "mediaRuntimes" | "imageRuntimes" | "modelRuntimes"
  >,
  clips: RenderClip[],
  time: number,
  focusClipId?: string,
): RenderFrameIndex {
  const frame = runtimeContext.reusableRenderFrameIndex;
  frame.clips = clips;
  frame.residentClips.length = 0;
  frame.activeClips.length = 0;
  frame.videoIds.clear();
  frame.imageIds.clear();
  frame.modelIds.clear();
  frame.particleIds.clear();
  frame.sceneObjectIds.clear();
  for (const clip of clips) {
    const active = focusClipId ? clip.id === focusClipId : time >= clip.start && time < clip.start + clip.duration;
    // A small hysteresis window hides decoder/model startup and avoids churn
    // during short reverse scrubs without pinning every future clip.
    const resident =
      active ||
      (!runtimeContext.fullResolutionImages && !focusClipId && clip.start >= time - 1 && clip.start <= time + 5);
    if (!resident) continue;
    frame.residentClips.push(clip);
    if (clip.assetId && runtimeContext.mediaRuntimes.get(clip.assetId)?.videoSink) frame.videoIds.add(clip.id);
    if (clip.assetId && runtimeContext.imageRuntimes.has(clip.assetId)) frame.imageIds.add(clip.id);
    if (clip.assetId && runtimeContext.modelRuntimes.has(clip.assetId)) frame.modelIds.add(clip.id);
    if (clip.particleSystem) frame.particleIds.add(clip.id);
    if (clip.sceneObject) frame.sceneObjectIds.add(clip.sceneObject.id);
    if (active) frame.activeClips.push(clip);
  }
  return frame;
}

export function currentRenderTimeline(
  runtimeContext: Pick<WorkerContext, "renderTimelineArray" | "renderTimeline" | "renderTimelineArrayDirty">,
) {
  if (runtimeContext.renderTimelineArrayDirty) {
    runtimeContext.renderTimelineArray = [...runtimeContext.renderTimeline.values()];
    runtimeContext.renderTimelineArrayDirty = false;
  }
  return runtimeContext.renderTimelineArray;
}

export async function preloadTimelineObjects(
  runtimeContext: Pick<
    WorkerContext,
    | "graphics"
    | "previewFocusClipId"
    | "renderTimeline"
    | "lastTimelineTime"
    | "previewFps"
    | "THREE"
    | "playbackActive"
    | "currentRenderTimeline"
    | "evaluateClipsAtTime"
    | "createRenderFrameIndex"
    | "updateTimelineSceneObjects"
    | "updateImageSurfaces"
    | "updateModelSurfaces"
    | "updateParticleSurfaces"
    | "updateVideoSurfaces"
    | "applyTimelineHierarchy"
    | "reportActiveSceneObjectCount"
    | "deferPreviewFrameRelease"
    | "reportedVideoClips"
    | "send"
  >,
) {
  if (!runtimeContext.graphics) return;
  const focusedClip = runtimeContext.previewFocusClipId
    ? runtimeContext.renderTimeline.get(runtimeContext.previewFocusClipId)
    : undefined;
  const preloadTime = focusedClip
    ? runtimeContext.THREE.MathUtils.clamp(
        runtimeContext.lastTimelineTime,
        focusedClip.start,
        Math.max(focusedClip.start, focusedClip.start + focusedClip.duration - 1 / runtimeContext.previewFps),
      )
    : runtimeContext.lastTimelineTime;
  if (runtimeContext.playbackActive) return;
  const clips = runtimeContext.evaluateClipsAtTime(runtimeContext.currentRenderTimeline(), preloadTime);
  const frame = runtimeContext.createRenderFrameIndex(clips, preloadTime, runtimeContext.previewFocusClipId);
  await runtimeContext.updateTimelineSceneObjects(frame);
  runtimeContext.updateImageSurfaces(frame);
  runtimeContext.updateModelSurfaces(preloadTime, frame);
  runtimeContext.updateParticleSurfaces(preloadTime, frame);
  const { retiredFrames, readyClipIds, samplesToClose } = await runtimeContext.updateVideoSurfaces(preloadTime, frame);
  runtimeContext.applyTimelineHierarchy(frame.activeClips);
  runtimeContext.reportActiveSceneObjectCount();
  runtimeContext.deferPreviewFrameRelease(retiredFrames);
  samplesToClose.forEach((sample) => sample?.close());
  for (const ready of readyClipIds) {
    runtimeContext.reportedVideoClips.add(ready.clipId);
    runtimeContext.send({ type: "video-frame-ready", ...ready });
  }
}

export async function renderRealtime(
  runtimeContext: Pick<
    WorkerContext,
    | "VideoFrame"
    | "graphics"
    | "presentedPreviewFrame"
    | "performance"
    | "evaluateClipsAtTime"
    | "createRenderFrameIndex"
    | "cachedPreviewSurface"
    | "updateTimelineSceneObjects"
    | "updateImageSurfaces"
    | "updateModelSurfaces"
    | "updateParticleSurfaces"
    | "frameTiming"
    | "playbackActive"
    | "updateVideoSurfaces"
    | "applyTimelineHierarchy"
    | "reportActiveSceneObjectCount"
    | "transformHandleClipId"
    | "timelineRoots"
    | "previewView"
    | "height"
    | "timelineRevision"
    | "transformHandles"
    | "cameraHandlesVisible"
    | "cameraHandles"
    | "syncTextCaret"
    | "previewFps"
    | "pluginRuntime"
    | "frameRetirement"
    | "canvas"
    | "previewFrameKey"
    | "mediaRuntimes"
    | "videoSurfaces"
    | "SequentialSampleCursor"
    | "reportedVideoClips"
    | "completePreviewPresentation"
  >,
  time: number,
  capturePreview: boolean,
  clips: RenderClip[] = [],
  focusClipId?: string,
  isCurrent: () => boolean = () => true,
) {
  if (!runtimeContext.graphics || !isCurrent()) return { frameMs: 0, videoFramesReady: 0 };
  if (!capturePreview) runtimeContext.presentedPreviewFrame.clear();
  const sceneStartedAt = runtimeContext.performance.now();
  clips = runtimeContext.evaluateClipsAtTime(clips, time);
  const frame = runtimeContext.createRenderFrameIndex(clips, time, focusClipId);
  if (runtimeContext.cachedPreviewSurface) runtimeContext.cachedPreviewSurface.mesh.visible = false;
  await runtimeContext.updateTimelineSceneObjects(frame);
  if (!isCurrent()) return { frameMs: 0, videoFramesReady: 0 };
  runtimeContext.updateImageSurfaces(frame);
  runtimeContext.updateModelSurfaces(time, frame);
  runtimeContext.updateParticleSurfaces(time, frame);
  if (runtimeContext.frameTiming)
    runtimeContext.frameTiming.sceneMs = runtimeContext.performance.now() - sceneStartedAt;
  const decodeStartedAt = runtimeContext.performance.now();
  const { retiredFrames, readyClipIds, samplesToClose } = await runtimeContext.updateVideoSurfaces(
    time,
    frame,
    runtimeContext.playbackActive ? "playback" : "seek",
    isCurrent,
  );
  if (runtimeContext.frameTiming)
    runtimeContext.frameTiming.decodeMs = runtimeContext.performance.now() - decodeStartedAt;
  try {
    if (!isCurrent()) return { frameMs: 0, videoFramesReady: 0 };
    runtimeContext.applyTimelineHierarchy(frame.activeClips);
    runtimeContext.reportActiveSceneObjectCount();
    runtimeContext.transformHandles?.sync(
      runtimeContext.previewView === "camera" && !runtimeContext.playbackActive && runtimeContext.transformHandleClipId
        ? runtimeContext.timelineRoots.get(runtimeContext.transformHandleClipId)
        : undefined,
      runtimeContext.graphics.previewCamera,
      runtimeContext.height,
      `${runtimeContext.timelineRevision}:${time}`,
    );
    runtimeContext.cameraHandles?.sync(
      runtimeContext.graphics.camera,
      runtimeContext.graphics.previewCamera,
      runtimeContext.height,
      runtimeContext.previewView === "inspector",
      runtimeContext.cameraHandlesVisible,
    );
    runtimeContext.syncTextCaret();
    const pluginStartedAt = runtimeContext.performance.now();
    if (runtimeContext.frameTiming)
      runtimeContext.frameTiming.sceneMs += pluginStartedAt - decodeStartedAt - runtimeContext.frameTiming.decodeMs;
    await runtimeContext.pluginRuntime.runFrame({
      time,
      fps: runtimeContext.previewFps,
      mode: runtimeContext.playbackActive ? "playback" : "realtime",
    });
    if (!isCurrent()) return { frameMs: 0, videoFramesReady: 0 };
    if (runtimeContext.frameTiming)
      runtimeContext.frameTiming.pluginMs = runtimeContext.performance.now() - pluginStartedAt;
    await runtimeContext.frameRetirement.waitForSlot();
    if (!isCurrent()) return { frameMs: 0, videoFramesReady: 0 };
    const renderStartedAt = runtimeContext.performance.now();
    runtimeContext.graphics.render(runtimeContext.previewView);
    if (capturePreview && runtimeContext.canvas) {
      try {
        // Snapshot before yielding: the WebGPU canvas need not preserve its
        // drawing buffer after presentation or another render/resize.
        const snapshot = new runtimeContext.VideoFrame(runtimeContext.canvas, {
          timestamp: Math.round(time * 1_000_000),
        });
        runtimeContext.presentedPreviewFrame.replace(
          runtimeContext.previewFrameKey(time, runtimeContext.previewFps),
          time,
          snapshot,
        );
      } catch {
        runtimeContext.presentedPreviewFrame.clear();
      }
    }
    const renderedAt = runtimeContext.performance.now();
    if (runtimeContext.frameTiming) runtimeContext.frameTiming.submitMs = renderedAt - renderStartedAt;
    // Start at most two upcoming cursors after submitting visible work. Their
    // internal queues own their samples and never mutate Three.js scene objects.
    if (runtimeContext.playbackActive) {
      let warmed = 0;
      for (const clip of frame.residentClips) {
        if (warmed >= 2) break;
        if (!clip.assetId || clip.start <= time || !clip.visible) continue;
        const runtime = runtimeContext.mediaRuntimes.get(clip.assetId);
        const surface = runtimeContext.videoSurfaces.get(clip.id);
        if (!surface || !runtime?.videoSink) continue;
        surface.playbackCursor ??= new runtimeContext.SequentialSampleCursor<VideoSample>((start) =>
          runtime.videoSink!.samples(start)[Symbol.asyncIterator](),
        );
        try {
          surface.playbackCursor.prime(Math.max(0, clip.offset));
        } catch {
          surface.playbackCursor.close();
        }
        warmed++;
      }
    }
    for (const ready of readyClipIds) {
      runtimeContext.reportedVideoClips.add(ready.clipId);
    }
    return { frameMs: renderedAt - renderStartedAt, videoFramesReady: readyClipIds.length };
  } finally {
    runtimeContext.completePreviewPresentation(retiredFrames);
    samplesToClose.forEach((sample) => sample?.close());
  }
}

export async function render(
  runtimeContext: Pick<
    WorkerContext,
    | "projectGeneration"
    | "requestedGeneration"
    | "previewRenderRevision"
    | "appliedPreviewRenderRevision"
    | "renderTimeline"
    | "currentRenderTimeline"
    | "THREE"
    | "lastTimelineTime"
    | "previewFps"
    | "playbackActive"
    | "videoSurfaces"
    | "graphics"
    | "sceneSettings"
    | "latestGpuMs"
    | "frameTimingLastSubmitMs"
    | "performance"
    | "adaptivePreviewQuality"
    | "transformHandles"
    | "cameraHandles"
    | "previewView"
    | "frameTiming"
    | "ramPreviewEnabled"
    | "pluginRuntime"
    | "previewFrameKey"
    | "presentedPreviewFrame"
    | "renderCachedPreview"
    | "evaluateSceneSettingsAtTime"
    | "transformHandleClipId"
    | "textCaretState"
    | "renderRealtime"
    | "lastPreviewCaptureMs"
    | "encodePreviewFrame"
    | "previewFocusClipId"
  >,
  time: number,
  shouldCache: boolean,
  mode: "realtime" | "playback",
  fps: number,
  focusClipId = runtimeContext.previewFocusClipId,
  revision = runtimeContext.appliedPreviewRenderRevision,
) {
  const generation = runtimeContext.projectGeneration;
  const isCurrent = () =>
    generation === runtimeContext.requestedGeneration && revision === runtimeContext.previewRenderRevision;
  if (!isCurrent()) return;
  // Internal redraws retain the last started request's revision and time. They
  // must not redraw an old playhead while a newer client request is pending.
  runtimeContext.appliedPreviewRenderRevision = revision;
  const focusedClip = focusClipId ? runtimeContext.renderTimeline.get(focusClipId) : undefined;
  const clips = runtimeContext.currentRenderTimeline();
  const renderTime = focusedClip
    ? runtimeContext.THREE.MathUtils.clamp(
        time,
        focusedClip.start,
        Math.max(focusedClip.start, focusedClip.start + focusedClip.duration - 1 / Math.max(1, fps)),
      )
    : time;
  runtimeContext.lastTimelineTime = time;
  runtimeContext.previewFps = Math.max(1, Math.min(120, fps));
  const wasPlaying = runtimeContext.playbackActive;
  runtimeContext.playbackActive = mode === "playback";
  if (wasPlaying && !runtimeContext.playbackActive) {
    for (const surface of runtimeContext.videoSurfaces.values()) {
      surface.playbackCursor?.close();
      surface.playbackCursor = undefined;
    }
  }
  runtimeContext.graphics?.setObjectPreviewActive(Boolean(focusClipId));
  runtimeContext.graphics?.setPerformanceScale(
    runtimeContext.adaptivePreviewQuality.update(
      runtimeContext.sceneSettings.renderer.adaptivePreview === true,
      runtimeContext.playbackActive,
      runtimeContext.latestGpuMs ?? runtimeContext.frameTimingLastSubmitMs,
      runtimeContext.previewFps,
      runtimeContext.performance.now(),
    ),
  );
  if (runtimeContext.playbackActive) {
    runtimeContext.transformHandles?.sync();
    if (runtimeContext.previewView !== "inspector") runtimeContext.cameraHandles?.sync();
  }
  if (
    runtimeContext.previewView === "camera" &&
    !focusClipId &&
    mode === "playback" &&
    runtimeContext.ramPreviewEnabled &&
    !runtimeContext.pluginRuntime.hasFrameHooks &&
    (wasPlaying ||
      runtimeContext.presentedPreviewFrame.get(
        runtimeContext.previewFrameKey(renderTime, runtimeContext.previewFps),
        renderTime,
      )) &&
    (await runtimeContext.renderCachedPreview(renderTime, runtimeContext.previewFps, isCurrent))
  ) {
    if (runtimeContext.frameTiming) runtimeContext.frameTiming.cacheHit = true;
    return { previewSource: "cache" as const };
  }
  if (!isCurrent()) return;
  if (runtimeContext.sceneSettings.keyframes?.length || runtimeContext.sceneSettings.cameraCuts?.length)
    runtimeContext.graphics?.applySettings(
      runtimeContext.evaluateSceneSettingsAtTime(runtimeContext.sceneSettings, renderTime),
    );
  const cacheable =
    runtimeContext.previewView === "camera" &&
    !focusClipId &&
    runtimeContext.ramPreviewEnabled &&
    !runtimeContext.pluginRuntime.hasFrameHooks &&
    (runtimeContext.playbackActive ||
      (!runtimeContext.transformHandleClipId && !runtimeContext.textCaretState?.clipId));
  const { frameMs, videoFramesReady } = await runtimeContext.renderRealtime(
    renderTime,
    cacheable && (shouldCache || runtimeContext.playbackActive),
    clips,
    focusClipId,
    isCurrent,
  );
  if (!isCurrent()) {
    runtimeContext.presentedPreviewFrame.clear();
    return;
  }
  // Encode the immutable snapshot of this submission, never re-read the canvas
  // after an await. Keep one uncompressed stopped frame for identical resume.
  const spentMs =
    (runtimeContext.frameTiming?.submitMs ?? frameMs) +
    (runtimeContext.frameTiming?.decodeMs ?? 0) +
    (runtimeContext.frameTiming?.sceneMs ?? 0) +
    (runtimeContext.frameTiming?.pluginMs ?? 0) +
    (runtimeContext.frameTiming?.queueMs ?? 0);
  const spareBudget =
    !runtimeContext.playbackActive ||
    Math.max(spentMs, runtimeContext.latestGpuMs ?? 0) + runtimeContext.lastPreviewCaptureMs <
      (1000 / runtimeContext.previewFps) * 0.65;
  const snapshot = runtimeContext.presentedPreviewFrame.get(
    runtimeContext.previewFrameKey(renderTime, runtimeContext.previewFps),
    renderTime,
  );
  if (cacheable && spareBudget && (shouldCache || runtimeContext.playbackActive) && snapshot) {
    const captureStartedAt = runtimeContext.performance.now();
    if (runtimeContext.encodePreviewFrame(snapshot, renderTime, runtimeContext.previewFps))
      runtimeContext.lastPreviewCaptureMs = runtimeContext.performance.now() - captureStartedAt;
  }
  if (runtimeContext.playbackActive) runtimeContext.presentedPreviewFrame.clear();
  return { previewSource: "realtime" as const, ...(videoFramesReady ? { videoFramesReady } : {}) };
}
