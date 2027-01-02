import { RenderFrameIndex } from "./worker-types";

import * as THREE from "three/webgpu";

import type {
  CameraHandleKind,
  EngineRequest,
  EngineResponse,
  PreviewPickResult,
  RenderClip,
  SceneObjectSpec,
  TimelinePatch,
  TimelineSnapshot,
  TransformHandleKind,
} from "../protocol/engine-protocol";

import type { WorkerContext } from "./worker-context";
export function denyExternalConnections(runtimeContext: Pick<WorkerContext, "worker">) {
  const unavailable = () => {
    throw new TypeError("レンダラーWorkerからの外部接続は禁止されています");
  };
  Object.defineProperty(runtimeContext.worker, "fetch", {
    configurable: false,
    enumerable: true,
    writable: false,
    value: () => Promise.reject(new TypeError("レンダラーWorkerからのfetchは禁止されています")),
  });
  for (const name of [
    "WebSocket",
    "EventSource",
    "XMLHttpRequest",
    "WebTransport",
    "RTCPeerConnection",
    "webkitRTCPeerConnection",
    "importScripts",
  ] as const) {
    if (name in runtimeContext.worker)
      Object.defineProperty(runtimeContext.worker, name, { configurable: false, writable: false, value: unavailable });
  }
}

export function syncTextCaret(
  runtimeContext: Pick<
    WorkerContext,
    | "textCaretState"
    | "timelineRoots"
    | "worldVisible"
    | "playbackActive"
    | "textCaret"
    | "lastTextCaretLocation"
    | "graphics"
    | "send"
  >,
) {
  const root = runtimeContext.textCaretState?.clipId
    ? runtimeContext.timelineRoots.get(runtimeContext.textCaretState.clipId)
    : undefined;
  runtimeContext.textCaret.sync(
    root,
    runtimeContext.textCaretState?.offset,
    Boolean(
      root &&
      runtimeContext.worldVisible(root) &&
      !runtimeContext.playbackActive &&
      runtimeContext.textCaretState?.visible,
    ),
  );
  if (!runtimeContext.textCaretState?.clipId || !runtimeContext.graphics) {
    runtimeContext.lastTextCaretLocation = undefined;
    return;
  }
  const position = runtimeContext.textCaret.screenPosition(runtimeContext.graphics.previewCamera);
  if (
    runtimeContext.lastTextCaretLocation?.clipId === runtimeContext.textCaretState.clipId &&
    runtimeContext.lastTextCaretLocation.offset === runtimeContext.textCaretState.offset &&
    runtimeContext.lastTextCaretLocation.position?.x === position?.x &&
    runtimeContext.lastTextCaretLocation.position?.y === position?.y
  )
    return;
  runtimeContext.lastTextCaretLocation = {
    type: "text-caret-position",
    clipId: runtimeContext.textCaretState.clipId,
    offset: runtimeContext.textCaretState.offset,
    position,
  };
  runtimeContext.send(runtimeContext.lastTextCaretLocation);
}

export function closeVideoFrames(_runtimeContext: Pick<WorkerContext, never>, frames: VideoFrame[]) {
  for (const frame of frames) {
    try {
      frame.close();
    } catch {
      /* A decoder error may already have invalidated the frame. */
    }
  }
}

export function deferPreviewFrameRelease(
  runtimeContext: Pick<WorkerContext, "deferredPreviewFrames">,
  frames: VideoFrame[],
) {
  runtimeContext.deferredPreviewFrames.push(...frames);
}

export function completePreviewPresentation(
  runtimeContext: Pick<
    WorkerContext,
    "deferredPreviewFrames" | "closeVideoFrames" | "graphics" | "submittedGpuWork" | "frameRetirement"
  >,
  retiredFrames: VideoFrame[],
) {
  const frames = [...runtimeContext.deferredPreviewFrames, ...retiredFrames];
  runtimeContext.deferredPreviewFrames = [];
  if (runtimeContext.graphics)
    runtimeContext.frameRetirement.retire(frames, runtimeContext.submittedGpuWork(runtimeContext.graphics.renderer));
  else runtimeContext.closeVideoFrames(frames);
}

export function resolveImageTexture(
  runtimeContext: Pick<WorkerContext, "imageRuntimes" | "THREE">,
  assetId: string,
  usage: "color" | "data" | "normal" | "background" | "environment",
) {
  const runtime = runtimeContext.imageRuntimes.get(assetId);
  if (!runtime) return undefined;
  let texture = runtime.textures.get(usage);
  if (texture) return texture;
  const preserveHdr = usage === "background" || usage === "environment";
  texture =
    preserveHdr && runtime.sourceTexture
      ? runtime.sourceTexture.clone()
      : new runtimeContext.THREE.Texture(runtime.bitmap);
  if (!(preserveHdr && runtime.sourceTexture)) texture.flipY = runtime.bitmapFlipY;
  texture.colorSpace =
    usage === "color" || usage === "background" || usage === "environment"
      ? runtimeContext.THREE.SRGBColorSpace
      : runtimeContext.THREE.NoColorSpace;
  if (usage === "background" || usage === "environment")
    texture.mapping = runtimeContext.THREE.EquirectangularReflectionMapping;
  texture.needsUpdate = true;
  runtime.textures.set(usage, texture);
  return texture;
}

export function send(
  runtimeContext: Pick<WorkerContext, "projectGeneration" | "channelPort">,
  message: EngineResponse,
  transfer: Transferable[] = [],
) {
  runtimeContext.channelPort?.postMessage({ ...message, generation: runtimeContext.projectGeneration }, transfer);
}

export async function initialize(
  runtimeContext: Pick<
    WorkerContext,
    | "mediaBuffer"
    | "ramPreviewEnabled"
    | "requestedPreviewMaxBytes"
    | "rebalanceMemory"
    | "replaceCanvas"
    | "graphics"
    | "sceneSettings"
    | "send"
    | "cacheStatus"
    | "sendMediaBufferState"
  >,
  message: Extract<EngineRequest, { type: "init" }>,
) {
  if (message.mediaBufferMaxBytes) runtimeContext.mediaBuffer.setMaxBytes(message.mediaBufferMaxBytes);
  if (message.previewCache) {
    runtimeContext.ramPreviewEnabled = message.previewCache.enabled;
    runtimeContext.requestedPreviewMaxBytes = Math.max(0, message.previewCache.maxBytes);
    runtimeContext.rebalanceMemory();
  }
  await runtimeContext.replaceCanvas(message.canvas, message.width, message.height, message.dpr);
  if (!runtimeContext.graphics) throw new Error("Three.js scene is not initialized");
  runtimeContext.send({
    type: "ready",
    backend: runtimeContext.graphics.backend,
    mediaBunnyReady: true,
    cameraProjection: runtimeContext.sceneSettings.camera.projection,
  });
  runtimeContext.cacheStatus(true);
  runtimeContext.sendMediaBufferState();
}

export async function replaceCanvas(
  runtimeContext: Pick<
    WorkerContext,
    | "frameRetirement"
    | "graphics"
    | "submittedGpuWork"
    | "decodedPreviewQueue"
    | "resetPreviewDecoder"
    | "removeVideoSurface"
    | "videoSurfaces"
    | "removeImageSurface"
    | "imageSurfaces"
    | "removeModelSurface"
    | "modelSurfaces"
    | "removeParticleSurface"
    | "particleSurfaces"
    | "cachedPreviewSurface"
    | "textCaret"
    | "sceneCore"
    | "transformHandles"
    | "cameraHandles"
    | "timelineParkingRoot"
    | "deferredPreviewFrames"
    | "closeVideoFrames"
    | "encoder"
    | "canvas"
    | "width"
    | "height"
    | "dpr"
    | "sceneSettings"
    | "send"
    | "recoverRenderer"
    | "resolveImageTexture"
    | "ThreeRendererCore"
    | "ThreeSceneCore"
    | "pluginRuntime"
    | "ThreeTransformHandles"
    | "ThreeCameraHandles"
    | "THREE"
    | "sceneClipSignatures"
    | "sceneClipStructuralSignatures"
    | "timelineRoots"
    | "reportedSceneObjectCount"
    | "reportedImageObjectCount"
    | "activeSceneObjectCount"
    | "activeModelObjectCount"
    | "activeParticleObjectCount"
    | "standaloneObjects"
    | "invalidatePreviewCache"
    | "setupEncoder"
  >,
  nextCanvas: OffscreenCanvas,
  nextWidth: number,
  nextHeight: number,
  nextDpr: number,
) {
  await runtimeContext.frameRetirement.drain();
  if (runtimeContext.graphics) await runtimeContext.submittedGpuWork(runtimeContext.graphics.renderer);
  runtimeContext.decodedPreviewQueue.clear();
  runtimeContext.resetPreviewDecoder();
  for (const id of [...runtimeContext.videoSurfaces.keys()]) runtimeContext.removeVideoSurface(id);
  for (const id of [...runtimeContext.imageSurfaces.keys()]) runtimeContext.removeImageSurface(id);
  for (const id of [...runtimeContext.modelSurfaces.keys()]) runtimeContext.removeModelSurface(id);
  for (const id of [...runtimeContext.particleSurfaces.keys()]) runtimeContext.removeParticleSurface(id);
  if (runtimeContext.cachedPreviewSurface) {
    runtimeContext.cachedPreviewSurface.frame?.close();
    runtimeContext.cachedPreviewSurface.texture.dispose();
    runtimeContext.cachedPreviewSurface.mesh.geometry.dispose();
    runtimeContext.cachedPreviewSurface.mesh.material.dispose();
    runtimeContext.cachedPreviewSurface = null;
  }
  runtimeContext.textCaret.sync();
  runtimeContext.sceneCore?.dispose();
  runtimeContext.transformHandles?.dispose();
  runtimeContext.transformHandles = null;
  runtimeContext.cameraHandles?.dispose();
  runtimeContext.cameraHandles = null;
  runtimeContext.timelineParkingRoot = null;
  await runtimeContext.frameRetirement.drain();
  await runtimeContext.graphics?.dispose();
  runtimeContext.closeVideoFrames(runtimeContext.deferredPreviewFrames);
  runtimeContext.deferredPreviewFrames = [];
  runtimeContext.encoder?.close();
  runtimeContext.encoder = null;
  runtimeContext.canvas = nextCanvas;
  runtimeContext.width = Math.max(1, nextWidth);
  runtimeContext.height = Math.max(1, nextHeight);
  runtimeContext.dpr = nextDpr;
  runtimeContext.graphics = await runtimeContext.ThreeRendererCore.create(
    runtimeContext.canvas,
    runtimeContext.width,
    runtimeContext.height,
    runtimeContext.dpr,
    runtimeContext.sceneSettings,
    {
      onError: (message) => runtimeContext.send({ type: "error", message: `GPU: ${message}` }),
      onDeviceLost: (message) => {
        runtimeContext.send({ type: "error", message: `${message} — rendererを復旧します` });
        void runtimeContext.recoverRenderer();
      },
      resolveTexture: (assetId, usage) => runtimeContext.resolveImageTexture(assetId, usage),
    },
  );
  runtimeContext.sceneCore = new runtimeContext.ThreeSceneCore(
    runtimeContext.graphics.scene,
    (assetId, usage) => runtimeContext.resolveImageTexture(assetId, usage),
    runtimeContext.pluginRuntime.registry,
  );
  runtimeContext.transformHandles = new runtimeContext.ThreeTransformHandles(
    runtimeContext.graphics.previewOverlayScene,
  );
  runtimeContext.cameraHandles = new runtimeContext.ThreeCameraHandles(runtimeContext.graphics.scene);
  runtimeContext.timelineParkingRoot = new runtimeContext.THREE.Group();
  runtimeContext.timelineParkingRoot.name = "editor:timeline-parking";
  runtimeContext.timelineParkingRoot.position.set(1_000_000, 1_000_000, 1_000_000);
  runtimeContext.timelineParkingRoot.visible = false;
  runtimeContext.graphics.scene.add(runtimeContext.timelineParkingRoot);
  runtimeContext.sceneClipSignatures.clear();
  runtimeContext.sceneClipStructuralSignatures.clear();
  runtimeContext.timelineRoots.clear();
  runtimeContext.reportedSceneObjectCount = -1;
  runtimeContext.reportedImageObjectCount = -1;
  runtimeContext.activeSceneObjectCount = 0;
  runtimeContext.activeModelObjectCount = 0;
  runtimeContext.activeParticleObjectCount = 0;
  for (const object of runtimeContext.standaloneObjects.values()) await runtimeContext.sceneCore.upsert(object);
  runtimeContext.invalidatePreviewCache();
  runtimeContext.setupEncoder();
}

export async function recoverRenderer(
  runtimeContext: Pick<
    WorkerContext,
    | "recoveringGraphics"
    | "canvas"
    | "width"
    | "height"
    | "dpr"
    | "replaceCanvas"
    | "graphics"
    | "sceneSettings"
    | "send"
    | "lastTimelineTime"
    | "previewFps"
    | "render"
  >,
) {
  if (runtimeContext.recoveringGraphics || !runtimeContext.canvas) return;
  runtimeContext.recoveringGraphics = true;
  try {
    await runtimeContext.replaceCanvas(
      runtimeContext.canvas,
      runtimeContext.width,
      runtimeContext.height,
      runtimeContext.dpr,
    );
    if (!runtimeContext.graphics) throw new Error("renderer recreation failed");
    runtimeContext.send({
      type: "ready",
      backend: runtimeContext.graphics.backend,
      mediaBunnyReady: true,
      cameraProjection: runtimeContext.sceneSettings.camera.projection,
    });
    await runtimeContext.render(runtimeContext.lastTimelineTime, false, "realtime", runtimeContext.previewFps);
  } catch (error) {
    runtimeContext.send({
      type: "error",
      message: `GPU rendererの復旧に失敗しました: ${error instanceof Error ? error.message : String(error)}`,
    });
  } finally {
    runtimeContext.recoveringGraphics = false;
  }
}

export function visualEffectSignature(
  runtimeContext: Pick<WorkerContext, "isNeutralColorGrading" | "shaderEffectStructure" | "maskStructure"> &
    Partial<Pick<WorkerContext, "pluginRuntime">>,
  clip: RenderClip,
) {
  return JSON.stringify([
    runtimeContext.isNeutralColorGrading(clip.colorGrading) ? null : true,
    runtimeContext.shaderEffectStructure(
      clip.effects.filter(
        (effect) => effect.kind !== "transform" && (effect.kind !== "opacity" || effect.filterRegion),
      ),
    ),
    runtimeContext.maskStructure(clip.masks),
    clip.propertyActionOrder,
    runtimeContext.pluginRuntime?.registry?.revision,
  ]);
}

export function closeVideoSampleCursors(runtimeContext: Pick<WorkerContext, "videoSurfaces">) {
  for (const surface of runtimeContext.videoSurfaces.values()) {
    surface.playbackCursor?.close();
    surface.playbackCursor = undefined;
  }
}

export function parkTimelineRoot(_runtimeContext: Pick<WorkerContext, never>, root: THREE.Object3D) {
  root.visible = false;
}

export function canParentObject(
  _runtimeContext: Pick<WorkerContext, never>,
  object: THREE.Object3D,
  parent: THREE.Object3D,
) {
  for (let current: THREE.Object3D | null = parent; current; current = current.parent)
    if (current === object) return false;
  return object !== parent;
}

export async function updateTimelineSceneObjects(
  runtimeContext: Pick<
    WorkerContext,
    | "sceneCore"
    | "textCaret"
    | "unregisterTimelineRoot"
    | "sceneClipSignatures"
    | "sceneClipStructuralSignatures"
    | "sceneObjectStructuralSignature"
    | "timelineRoots"
    | "send"
    | "parkTimelineRoot"
    | "activeSceneObjectCount"
  >,
  frame: RenderFrameIndex,
) {
  if (!runtimeContext.sceneCore) return false;
  // The caret owns its material; detach before replaced text roots are disposed.
  runtimeContext.textCaret.line.removeFromParent();
  let changed = false;
  for (const id of runtimeContext.sceneClipSignatures.keys()) {
    if (!frame.sceneObjectIds.has(id)) {
      const root = runtimeContext.sceneCore.getObject(id);
      runtimeContext.sceneCore.remove(id);
      if (root) runtimeContext.unregisterTimelineRoot(root);
      runtimeContext.sceneClipSignatures.delete(id);
      runtimeContext.sceneClipStructuralSignatures.delete(id);
      changed = true;
    }
  }
  for (const clip of frame.residentClips) {
    const object = clip.sceneObject;
    if (!object) continue;
    const signature = runtimeContext.sceneObjectStructuralSignature(object);
    if (runtimeContext.sceneClipStructuralSignatures.get(object.id) !== signature) {
      const root = await runtimeContext.sceneCore.upsert(object);
      runtimeContext.timelineRoots.set(clip.id, root);
      runtimeContext.sceneClipSignatures.set(object.id, object);
      runtimeContext.sceneClipStructuralSignatures.set(object.id, signature);
      runtimeContext.send({ type: "geometry-ready", id: object.id });
      changed = true;
    }
  }
  for (const objectId of runtimeContext.sceneClipSignatures.keys()) {
    const root = runtimeContext.sceneCore.getObject(objectId);
    if (root) runtimeContext.parkTimelineRoot(root);
  }
  runtimeContext.activeSceneObjectCount = 0;
  for (const clip of frame.activeClips) {
    if (!clip.sceneObject) continue;
    const root = runtimeContext.sceneCore.getObject(clip.sceneObject.id);
    if (!root) continue;
    root.visible = clip.sceneObject.visible ?? true;
    runtimeContext.activeSceneObjectCount++;
  }
  return changed;
}

export function sceneObjectStructuralSignature(
  runtimeContext: Pick<WorkerContext, "sceneObjectSignatureCache">,
  object: SceneObjectSpec,
) {
  const cached = runtimeContext.sceneObjectSignatureCache.get(object);
  if (cached) return cached;
  const signature = JSON.stringify(object);
  runtimeContext.sceneObjectSignatureCache.set(object, signature);
  return signature;
}

export function reportActiveSceneObjectCount(
  runtimeContext: Pick<
    WorkerContext,
    | "activeSceneObjectCount"
    | "activeModelObjectCount"
    | "activeParticleObjectCount"
    | "reportedSceneObjectCount"
    | "send"
  >,
) {
  const total =
    runtimeContext.activeSceneObjectCount +
    runtimeContext.activeModelObjectCount +
    runtimeContext.activeParticleObjectCount;
  if (runtimeContext.reportedSceneObjectCount !== total) {
    runtimeContext.reportedSceneObjectCount = total;
    runtimeContext.send({ type: "scene-object-count", count: total });
  }
}

export function clipPickResult(
  runtimeContext: Pick<
    WorkerContext,
    | "sceneClipSignatures"
    | "timelineRoots"
    | "graphics"
    | "previewTextBounds"
    | "previewRaycaster"
    | "previewTextCaretOffset"
  >,
  clipId: string,
): PreviewPickResult {
  if (runtimeContext.sceneClipSignatures.get(`timeline:${clipId}`)?.geometry.kind !== "text2d") return { clipId };
  const root = runtimeContext.timelineRoots.get(clipId);
  const textBounds =
    root && runtimeContext.graphics
      ? runtimeContext.previewTextBounds(root, runtimeContext.graphics.previewCamera)
      : undefined;
  return {
    clipId,
    textBounds,
    textCaretOffset: root
      ? runtimeContext.previewTextCaretOffset(root, runtimeContext.previewRaycaster.ray)
      : undefined,
  };
}

export function pickSceneObject(
  runtimeContext: Pick<
    WorkerContext,
    | "graphics"
    | "previewRaycaster"
    | "matchPreviewLayerMask"
    | "THREE"
    | "previewPointer"
    | "previewPickRoots"
    | "transformHandles"
    | "cameraHandles"
    | "previewView"
    | "activePickRoots"
    | "comparePickIntersections"
    | "worldVisible"
    | "cachedPreviewSurface"
    | "transformHandleClipId"
    | "clipPickResult"
    | "cameraHandleKind"
    | "sceneSettings"
  >,
  ndcX: number,
  ndcY: number,
) {
  if (!runtimeContext.graphics) return {};
  // Camera-view picking must not see the inspector-only camera helper: its
  // near-plane geometry covers the viewport and would swallow every object
  // hover before a timeline root can be reached.
  runtimeContext.matchPreviewLayerMask(runtimeContext.previewRaycaster, runtimeContext.graphics.previewCamera);
  runtimeContext.previewPointer.set(
    runtimeContext.THREE.MathUtils.clamp(ndcX, -1, 1),
    runtimeContext.THREE.MathUtils.clamp(ndcY, -1, 1),
  );
  runtimeContext.previewRaycaster.setFromCamera(runtimeContext.previewPointer, runtimeContext.graphics.previewCamera);
  runtimeContext.previewPickRoots.length = 0;
  if (runtimeContext.transformHandles?.pickRoot.visible)
    runtimeContext.previewPickRoots.push(runtimeContext.transformHandles.pickRoot);
  if (runtimeContext.previewView === "inspector") {
    for (const root of runtimeContext.cameraHandles?.pickRoots ?? [])
      if (root.visible) runtimeContext.previewPickRoots.push(root);
  }
  runtimeContext.previewPickRoots.push(...runtimeContext.activePickRoots);
  const intersections = runtimeContext.previewRaycaster
    .intersectObjects(runtimeContext.previewPickRoots, true)
    .filter(
      (hit) =>
        hit.object.visible &&
        runtimeContext.worldVisible(hit.object) &&
        hit.object !== runtimeContext.cachedPreviewSurface?.mesh,
    )
    .sort(runtimeContext.comparePickIntersections);
  const handleHit = intersections.find((hit) => typeof hit.object.userData.gfxTransformHandleKind === "string");
  if (handleHit && runtimeContext.transformHandleClipId) {
    return {
      ...runtimeContext.clipPickResult(runtimeContext.transformHandleClipId),
      handle: handleHit.object.userData.gfxTransformHandleKind as TransformHandleKind,
    } satisfies PreviewPickResult;
  }
  const boundsHit = intersections.some((hit) => hit.object.userData.gfxTransformBounds === true);
  if (boundsHit && runtimeContext.transformHandleClipId) {
    return runtimeContext.clipPickResult(runtimeContext.transformHandleClipId);
  }
  const cameraHandle =
    runtimeContext.previewView === "inspector"
      ? intersections
          .map((hit) => runtimeContext.cameraHandleKind(hit.object))
          .find((handle): handle is CameraHandleKind => Boolean(handle))
      : undefined;
  if (cameraHandle) return { camera: true, cameraHandle } satisfies PreviewPickResult;
  const cameraHit =
    runtimeContext.previewView === "inspector" &&
    intersections.some((hit) => {
      for (let object: THREE.Object3D | null = hit.object; object; object = object.parent) {
        if (object.userData.gfxCameraHandle || object.name === `editor:${runtimeContext.sceneSettings.camera.id}`)
          return true;
      }
      return false;
    });
  if (cameraHit) return { camera: true } satisfies PreviewPickResult;
  for (const hit of intersections) {
    let object: THREE.Object3D | null = hit.object;
    while (object) {
      if (object.name.startsWith("media:"))
        return { clipId: object.name.slice("media:".length) } satisfies PreviewPickResult;
      if (object.name.startsWith("timeline:"))
        return runtimeContext.clipPickResult(object.name.slice("timeline:".length));
      object = object.parent;
    }
  }
  return {};
}

export function cameraHandleKind(_runtimeContext: Pick<WorkerContext, never>, hitObject: THREE.Object3D) {
  for (let object: THREE.Object3D | null = hitObject; object; object = object.parent) {
    if (typeof object.userData.gfxCameraHandleKind === "string")
      return object.userData.gfxCameraHandleKind as CameraHandleKind;
  }
  return undefined;
}

export function comparePickIntersections(
  _runtimeContext: Pick<WorkerContext, never>,
  a: THREE.Intersection,
  b: THREE.Intersection,
) {
  return a.distance - b.distance;
}

export function unregisterTimelineRoot(runtimeContext: Pick<WorkerContext, "timelineRoots">, root: THREE.Object3D) {
  for (const [id, candidate] of runtimeContext.timelineRoots)
    if (candidate === root) runtimeContext.timelineRoots.delete(id);
}

export function applyTimelineHierarchy(
  runtimeContext: Pick<
    WorkerContext,
    "graphics" | "activePickRoots" | "activeHierarchyIds" | "timelineRoots" | "canParentObject"
  >,
  clips: RenderClip[],
) {
  if (!runtimeContext.graphics) return;
  runtimeContext.activePickRoots.length = 0;
  runtimeContext.activeHierarchyIds.clear();
  for (const clip of clips) runtimeContext.activeHierarchyIds.add(clip.id);
  for (const clip of clips) {
    const root = runtimeContext.timelineRoots.get(clip.id);
    if (!root) continue;
    const parent = clip.parentId ? runtimeContext.timelineRoots.get(clip.parentId) : runtimeContext.graphics.scene;
    if (parent && root.parent !== parent && runtimeContext.canParentObject(root, parent)) parent.add(root);
    if (root.visible && (!clip.parentId || !runtimeContext.activeHierarchyIds.has(clip.parentId)))
      runtimeContext.activePickRoots.push(root);
  }
}

export function worldVisible(_runtimeContext: Pick<WorkerContext, never>, object: THREE.Object3D) {
  for (let current: THREE.Object3D | null = object; current; current = current.parent)
    if (!current.visible) return false;
  return true;
}

export function applyTimelineSnapshot(
  runtimeContext: Pick<
    WorkerContext,
    "timelineRevision" | "renderTimeline" | "renderTimelineArrayDirty" | "invalidateTimelineRanges"
  >,
  snapshot: TimelineSnapshot,
) {
  if (snapshot.revision <= runtimeContext.timelineRevision) return;
  runtimeContext.timelineRevision = snapshot.revision;
  const invalidatedRanges: Array<{ start: number; end: number }> = [];
  const next = new Map(snapshot.clips.map((clip) => [clip.id, clip]));
  for (const [id, previous] of runtimeContext.renderTimeline) {
    const replacement = next.get(id);
    if (!replacement || JSON.stringify(previous) !== JSON.stringify(replacement)) {
      invalidatedRanges.push({ start: previous.start, end: previous.start + previous.duration });
    }
  }
  for (const clip of snapshot.clips) {
    const previous = runtimeContext.renderTimeline.get(clip.id);
    if (!previous || JSON.stringify(previous) !== JSON.stringify(clip)) {
      invalidatedRanges.push({ start: clip.start, end: clip.start + clip.duration });
    }
  }
  runtimeContext.renderTimeline.clear();
  for (const clip of snapshot.clips) runtimeContext.renderTimeline.set(clip.id, clip);
  runtimeContext.renderTimelineArrayDirty = true;
  runtimeContext.invalidateTimelineRanges(invalidatedRanges);
}

export function applyTimelinePatch(
  runtimeContext: Pick<
    WorkerContext,
    "timelineRevision" | "renderTimeline" | "renderTimelineArrayDirty" | "invalidateTimelineRanges"
  >,
  patch: TimelinePatch,
) {
  if (patch.revision <= runtimeContext.timelineRevision) return;
  runtimeContext.timelineRevision = patch.revision;
  const invalidatedRanges: Array<{ start: number; end: number }> = [];
  for (const id of patch.removes) {
    const previous = runtimeContext.renderTimeline.get(id);
    if (previous) invalidatedRanges.push({ start: previous.start, end: previous.start + previous.duration });
    runtimeContext.renderTimeline.delete(id);
  }
  for (const clip of patch.upserts) {
    const previous = runtimeContext.renderTimeline.get(clip.id);
    if (previous) invalidatedRanges.push({ start: previous.start, end: previous.start + previous.duration });
    invalidatedRanges.push({ start: clip.start, end: clip.start + clip.duration });
    runtimeContext.renderTimeline.set(clip.id, clip);
  }
  runtimeContext.renderTimelineArrayDirty = true;
  runtimeContext.invalidateTimelineRanges(invalidatedRanges);
}

export function invalidateTimelineRanges(
  runtimeContext: Pick<WorkerContext, "invalidatePreviewCache" | "cacheStatus">,
  ranges: Array<{ start: number; end: number }>,
) {
  if (!ranges.length) return;
  runtimeContext.invalidatePreviewCache();
  runtimeContext.cacheStatus();
}

export function applySceneSettingsPatch(
  runtimeContext: Pick<WorkerContext, "sceneSettings" | "graphics" | "invalidatePreviewCache" | "cacheStatus">,
  patch: NonNullable<Extract<EngineRequest, { type: "render" }>["sceneSettingsPatch"]>,
) {
  runtimeContext.sceneSettings = {
    ...runtimeContext.sceneSettings,
    background: { ...runtimeContext.sceneSettings.background, ...patch.background },
    camera: { ...runtimeContext.sceneSettings.camera, ...patch.camera },
    cameras: patch.cameras ?? runtimeContext.sceneSettings.cameras,
    cameraCuts: patch.cameraCuts === null ? undefined : (patch.cameraCuts ?? runtimeContext.sceneSettings.cameraCuts),
    renderer: { ...runtimeContext.sceneSettings.renderer, ...patch.renderer },
    lights: patch.lights ?? runtimeContext.sceneSettings.lights,
    keyframes: patch.keyframes === null ? undefined : (patch.keyframes ?? runtimeContext.sceneSettings.keyframes),
  };
  runtimeContext.graphics?.applySettings(runtimeContext.sceneSettings);
  runtimeContext.invalidatePreviewCache();
  runtimeContext.cacheStatus();
}

export async function resetProjectResources(
  runtimeContext: Pick<
    WorkerContext,
    | "assetPreparationLane"
    | "backgroundOperations"
    | "pendingAssetPublications"
    | "pluginRuntime"
    | "closeVideoSampleCursors"
    | "mediaBuffer"
    | "bufferedAssets"
    | "removeParticleSurface"
    | "particleSurfaces"
    | "sceneCore"
    | "standaloneObjects"
    | "renderTimeline"
    | "renderTimelineArray"
    | "renderTimelineArrayDirty"
    | "timelineRevision"
    | "sceneClipSignatures"
    | "sceneClipStructuralSignatures"
    | "timelineRoots"
    | "reportedVideoClips"
    | "activePickRoots"
    | "previewPickRoots"
    | "activeHierarchyIds"
    | "mediaRuntimes"
    | "thumbnailMediaRuntimes"
    | "waveformMediaRuntimes"
    | "imageRuntimes"
    | "modelRuntimes"
    | "reusableRenderFrameIndex"
    | "graphics"
    | "timelineThumbnailCache"
    | "timelineThumbnailCacheBytes"
    | "timelineThumbnailAssetRevisions"
    | "audioWaveformCache"
    | "canceledThumbnailRequests"
    | "releaseLocalFonts"
    | "invalidatePreviewCache"
    | "resetPreviewDecoder"
    | "frameRetirement"
    | "submittedGpuWork"
    | "encoder"
    | "cachedPreviewSurface"
    | "deferredPreviewFrames"
    | "closeVideoFrames"
    | "textCaretState"
    | "textCaret"
    | "transformHandleClipId"
    | "previewFocusClipId"
    | "memoryPreviewScale"
    | "previewPerformance"
    | "latestGpuMs"
    | "frameTimingLastSubmitMs"
    | "playbackActive"
    | "lastTimelineTime"
    | "lastMediaBufferStatus"
    | "lastCacheStatus"
    | "projectGeneration"
    | "setupEncoder"
    | "ramPreviewEnabled"
    | "cacheStatus"
    | "sendMediaBufferState"
    | "sceneSettings"
    | "send"
  >,
  generation: number,
) {
  runtimeContext.assetPreparationLane.cancelAll(() => {});
  await runtimeContext.assetPreparationLane.idle();
  await Promise.allSettled([...runtimeContext.backgroundOperations]);
  runtimeContext.pendingAssetPublications.clear();
  await runtimeContext.pluginRuntime.clear();
  runtimeContext.closeVideoSampleCursors();
  try {
    runtimeContext.mediaBuffer.clear();
  } catch (error) {
    console.error("Media disposal failed", error);
  }
  runtimeContext.bufferedAssets.clear();
  for (const id of [...runtimeContext.particleSurfaces.keys()]) runtimeContext.removeParticleSurface(id);
  runtimeContext.sceneCore?.dispose();
  runtimeContext.standaloneObjects.clear();
  runtimeContext.renderTimeline.clear();
  runtimeContext.renderTimelineArray = [];
  runtimeContext.renderTimelineArrayDirty = true;
  runtimeContext.timelineRevision = 0;
  runtimeContext.sceneClipSignatures.clear();
  runtimeContext.sceneClipStructuralSignatures.clear();
  runtimeContext.timelineRoots.clear();
  runtimeContext.reportedVideoClips.clear();
  runtimeContext.activePickRoots.length = 0;
  runtimeContext.previewPickRoots.length = 0;
  runtimeContext.activeHierarchyIds.clear();
  runtimeContext.mediaRuntimes.clear();
  runtimeContext.thumbnailMediaRuntimes.clear();
  runtimeContext.waveformMediaRuntimes.clear();
  runtimeContext.imageRuntimes.clear();
  runtimeContext.modelRuntimes.clear();
  for (const ids of [
    runtimeContext.reusableRenderFrameIndex.videoIds,
    runtimeContext.reusableRenderFrameIndex.imageIds,
    runtimeContext.reusableRenderFrameIndex.modelIds,
    runtimeContext.reusableRenderFrameIndex.particleIds,
    runtimeContext.reusableRenderFrameIndex.sceneObjectIds,
  ])
    ids.clear();
  if (runtimeContext.graphics) {
    runtimeContext.graphics.scene.background = null;
    runtimeContext.graphics.scene.environment = null;
    runtimeContext.graphics.invalidateTextures();
  }
  runtimeContext.timelineThumbnailCache.clear();
  runtimeContext.timelineThumbnailCacheBytes = 0;
  runtimeContext.timelineThumbnailAssetRevisions.clear();
  runtimeContext.audioWaveformCache.clear();
  runtimeContext.canceledThumbnailRequests.clear();
  runtimeContext.releaseLocalFonts();
  runtimeContext.invalidatePreviewCache();
  runtimeContext.resetPreviewDecoder();
  await runtimeContext.frameRetirement.drain();
  if (runtimeContext.graphics) await runtimeContext.submittedGpuWork(runtimeContext.graphics.renderer);
  runtimeContext.encoder?.close();
  runtimeContext.encoder = null;
  if (runtimeContext.cachedPreviewSurface) {
    runtimeContext.cachedPreviewSurface.frame?.close();
    runtimeContext.cachedPreviewSurface.texture.dispose();
    runtimeContext.cachedPreviewSurface.mesh.geometry.dispose();
    runtimeContext.cachedPreviewSurface.mesh.material.dispose();
    runtimeContext.cachedPreviewSurface.mesh.removeFromParent();
    runtimeContext.cachedPreviewSurface = null;
  }
  runtimeContext.closeVideoFrames(runtimeContext.deferredPreviewFrames);
  runtimeContext.deferredPreviewFrames = [];
  runtimeContext.textCaretState = undefined;
  runtimeContext.textCaret.sync();
  runtimeContext.transformHandleClipId = undefined;
  runtimeContext.previewFocusClipId = undefined;
  runtimeContext.memoryPreviewScale = 1;
  runtimeContext.graphics?.setMemoryPressure(1);
  runtimeContext.previewPerformance.clear();
  runtimeContext.latestGpuMs = undefined;
  runtimeContext.frameTimingLastSubmitMs = 0;
  runtimeContext.playbackActive = false;
  runtimeContext.lastTimelineTime = 0;
  runtimeContext.lastMediaBufferStatus = "";
  runtimeContext.lastCacheStatus = "";
  runtimeContext.reusableRenderFrameIndex.clips = [];
  runtimeContext.reusableRenderFrameIndex.residentClips.length = 0;
  runtimeContext.reusableRenderFrameIndex.activeClips.length = 0;
  runtimeContext.projectGeneration = generation;
  if (runtimeContext.ramPreviewEnabled) runtimeContext.setupEncoder();
  runtimeContext.cacheStatus(true);
  runtimeContext.sendMediaBufferState();
  if (runtimeContext.graphics)
    runtimeContext.send({
      type: "ready",
      backend: runtimeContext.graphics.backend,
      mediaBunnyReady: true,
      cameraProjection: runtimeContext.sceneSettings.camera.projection,
    });
}
