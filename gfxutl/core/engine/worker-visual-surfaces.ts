import { MediaRuntime, VideoSurface, ImageRuntime, ImageSurface, RenderFrameIndex } from "./worker-types";

import * as THREE from "three/webgpu";

import { type VideoSample, VideoSampleSink } from "mediabunny";
import type { ClipEffect, RenderClip } from "../protocol/engine-protocol";

import { EffectColorBindings } from "./effect-color-bindings";
import type { WorkerContext } from "./worker-context";
export function removeVideoSurface(
  runtimeContext: Pick<WorkerContext, "videoSurfaces" | "mediaBuffer" | "disposeVideoSurface">,
  id: string,
) {
  const surface = runtimeContext.videoSurfaces.get(id);
  if (!surface) return;
  if (runtimeContext.mediaBuffer.releaseInstance(surface.assetId, `three-video-surface:${id}`)) return;
  runtimeContext.disposeVideoSurface(id, surface);
}

export function disposeVideoSurface(
  runtimeContext: Pick<WorkerContext, "deferPreviewFrameRelease" | "videoSurfaces" | "timelineRoots">,
  id: string,
  surface: VideoSurface,
) {
  surface.playbackCursor?.close();
  if (surface.frame) runtimeContext.deferPreviewFrameRelease([surface.frame]);
  surface.frame = null;
  surface.texture.dispose();
  surface.mesh.geometry.dispose();
  surface.mesh.material.dispose();
  surface.mesh.removeFromParent();
  runtimeContext.videoSurfaces.delete(id);
  if (runtimeContext.timelineRoots.get(id) === surface.mesh) runtimeContext.timelineRoots.delete(id);
}

export function fittedPlaneSize(_runtimeContext: Pick<WorkerContext, never>, aspect: number) {
  const maxWidth = 15.4;
  const maxHeight = 8.6;
  return aspect >= maxWidth / maxHeight
    ? { width: maxWidth, height: maxWidth / aspect }
    : { width: maxHeight * aspect, height: maxHeight };
}

export function applyColorGrading(
  runtimeContext: Pick<
    WorkerContext,
    | "isNeutralColorGrading"
    | "vec3"
    | "float"
    | "pow"
    | "max"
    | "luminance"
    | "smoothstep"
    | "saturation"
    | "min"
    | "hue"
  >,
  input: any,
  grading: RenderClip["colorGrading"],
  bindings: EffectColorBindings,
) {
  if (runtimeContext.isNeutralColorGrading(grading)) return input;
  const scalar = (key: string) => bindings.resolveGrading(grading, key);
  const temperature = scalar("temperature").div(100).clamp(-1, 1);
  const tint = scalar("tint").div(100).clamp(-1, 1);
  const lift = runtimeContext.vec3(scalar("liftRed"), scalar("liftGreen"), scalar("liftBlue")).mul(0.002);
  const gamma = runtimeContext.vec3(
    runtimeContext.float(1).div(scalar("gammaRed").div(100).add(1).max(0.1)),
    runtimeContext.float(1).div(scalar("gammaGreen").div(100).add(1).max(0.1)),
    runtimeContext.float(1).div(scalar("gammaBlue").div(100).add(1).max(0.1)),
  );
  const gain = runtimeContext.vec3(scalar("gainRed"), scalar("gainGreen"), scalar("gainBlue")).div(100).add(1).max(0);
  let rgb = input
    .mul(runtimeContext.pow(2, scalar("exposure").clamp(-10, 10)))
    .mul(
      runtimeContext.vec3(
        runtimeContext.float(1).add(temperature.mul(0.18)).add(tint.mul(0.04)),
        runtimeContext.float(1).sub(tint.mul(0.1)),
        runtimeContext.float(1).sub(temperature.mul(0.18)).add(tint.mul(0.04)),
      ),
    )
    .add(lift);
  rgb = runtimeContext.pow(runtimeContext.max(rgb, runtimeContext.vec3(0)), gamma).mul(gain);
  rgb = rgb.sub(0.5).mul(scalar("contrast").div(100).add(1).max(0)).add(0.5);
  const luma = runtimeContext.luminance(rgb);
  rgb = rgb
    .add(
      runtimeContext
        .float(1)
        .sub(runtimeContext.smoothstep(0.05, 0.55, luma))
        .mul(scalar("shadows").mul(0.0028)),
    )
    .add(runtimeContext.smoothstep(0.45, 0.95, luma).mul(scalar("highlights").mul(0.0028)))
    .add(
      runtimeContext
        .float(1)
        .sub(runtimeContext.smoothstep(0, 0.22, luma))
        .mul(scalar("blacks").mul(0.0018)),
    )
    .add(runtimeContext.smoothstep(0.78, 1, luma).mul(scalar("whites").mul(0.0018)));
  rgb = runtimeContext.saturation(rgb, scalar("saturation").div(100).add(1).max(0));
  const channelMax = runtimeContext.max(rgb.r, runtimeContext.max(rgb.g, rgb.b));
  const channelMin = runtimeContext.min(rgb.r, runtimeContext.min(rgb.g, rgb.b));
  rgb = runtimeContext.saturation(
    rgb,
    runtimeContext.max(
      0,
      runtimeContext.float(1).add(
        scalar("vibrance")
          .div(100)
          .mul(runtimeContext.float(1).sub(channelMax.sub(channelMin))),
      ),
    ),
  );
  rgb = runtimeContext.hue(rgb, scalar("hue").mul(Math.PI / 180));
  const fade = scalar("fade").div(100).clamp(0, 1);
  return runtimeContext.max(
    rgb.mul(runtimeContext.float(1).sub(fade.mul(0.16))).add(runtimeContext.vec3(fade.mul(0.12))),
    runtimeContext.vec3(0),
  );
}

export function createVisualMaterial(
  runtimeContext: Pick<
    WorkerContext,
    | "OwnedResources"
    | "createFilterRegionNodeCache"
    | "isShaderEffect"
    | "EffectColorBindings"
    | "clipEffectChangesAlpha"
    | "THREE"
    | "resolveVisualOpacity"
    | "uniform"
    | "meshDeformedPosition"
    | "isNeutralColorGrading"
    | "textureNode"
    | "uv"
    | "vec4"
    | "textureSize"
    | "float"
    | "vec2"
    | "applyClipEffectNodes"
    | "resolveImageTexture"
    | "applyClipMaskNodes"
    | "applyColorGrading"
  >,
  texture: THREE.Texture,
  clip: RenderClip,
) {
  const resources = new runtimeContext.OwnedResources();
  try {
    const filterMasks = runtimeContext.createFilterRegionNodeCache();
    const activeEffects = clip.effects.filter(runtimeContext.isShaderEffect);
    const effectColors = new runtimeContext.EffectColorBindings();
    const activeMasks = clip.masks.filter((mask) => mask.enabled);
    const alphaMasked =
      texture.userData.gfxSourceAlpha === true ||
      activeMasks.length > 0 ||
      activeEffects.some(runtimeContext.clipEffectChangesAlpha);
    const hasFragmentEffects = activeEffects.some(
      (effect) =>
        effect.kind !== "transform" &&
        effect.kind !== "meshDeform" &&
        (effect.kind !== "opacity" || Boolean(effect.filterRegion)),
    );
    if (runtimeContext.isNeutralColorGrading(clip.colorGrading) && !activeMasks.length && !hasFragmentEffects) {
      const material = new runtimeContext.THREE.MeshBasicNodeMaterial({
        map: texture,
        transparent: alphaMasked || clip.opacity < 100,
        depthTest: true,
        depthWrite: !alphaMasked && clip.opacity >= 100,
        toneMapped: false,
      });
      const opacityNode = runtimeContext.uniform(runtimeContext.resolveVisualOpacity(clip.opacity, clip.effects));
      material.opacityNode = opacityNode;
      material.userData.gfxOpacityNode = opacityNode;
      material.userData.gfxAlphaMasked = alphaMasked;
      material.userData.gfxEffectColors = effectColors;
      material.positionNode = runtimeContext.meshDeformedPosition(activeEffects, filterMasks, effectColors);
      return material;
    }
    const sampleTexture = (coordinates: any) => {
      const node: any = runtimeContext.textureNode(texture, coordinates);
      // An explicit UV node disables TextureNode's transform matrix by default.
      // Re-enable it so offset/repeat changes made by crop reach every sample.
      node.setUpdateMatrix(true);
      return node;
    };
    const sampled: any = sampleTexture(runtimeContext.uv());
    let outputColor: any = runtimeContext.vec4(sampled.rgb, sampled.a);
    const applyEffects = () => {
      const sourceSize: any = runtimeContext.textureSize(runtimeContext.textureNode(texture));
      outputColor = runtimeContext.applyClipEffectNodes({
        resources,
        sample: sampleTexture,
        effects: activeEffects,
        filterMasks,
        texel: runtimeContext.vec2(
          runtimeContext.float(1).div(sourceSize.x),
          runtimeContext.float(1).div(sourceSize.y),
        ),
        input: outputColor,
        resolveColor: effectColors.resolve,
        resolveScalar: effectColors.resolveScalar,
        resolveRegion: effectColors.resolveRegion,
      });
    };
    const applyMasks = () => {
      outputColor = runtimeContext.applyClipMaskNodes(
        outputColor,
        activeMasks,
        runtimeContext.uv(),
        (assetId, coordinates) => {
          const maskTexture = runtimeContext.resolveImageTexture(assetId, "data");
          if (!maskTexture) return undefined;
          const node: any = runtimeContext.textureNode(maskTexture, coordinates);
          node.setUpdateMatrix(true);
          return node;
        },
        effectColors.resolveMask,
      );
    };
    const order = clip.propertyActionOrder ?? ["colorGrading", "effects", "masks"];
    for (const action of order) {
      if (action === "colorGrading")
        outputColor = runtimeContext.vec4(
          runtimeContext.applyColorGrading(outputColor.rgb, clip.colorGrading, effectColors),
          outputColor.a,
        );
      else if (action === "effects") applyEffects();
      else if (action === "masks") applyMasks();
    }
    const material = new runtimeContext.THREE.MeshBasicNodeMaterial({
      transparent: alphaMasked || clip.opacity < 100,
      depthTest: true,
      depthWrite: !alphaMasked && clip.opacity >= 100,
      toneMapped: false,
    });
    const opacityNode = runtimeContext.uniform(runtimeContext.resolveVisualOpacity(clip.opacity, clip.effects));
    material.opacityNode = opacityNode;
    material.userData.gfxOpacityNode = opacityNode;
    material.userData.gfxAlphaMasked = alphaMasked;
    material.userData.gfxEffectColors = effectColors;
    material.addEventListener("dispose", resources.dispose);
    material.colorNode = outputColor;
    material.positionNode = runtimeContext.meshDeformedPosition(activeEffects, filterMasks, effectColors);
    return material;
  } catch (error) {
    resources.dispose();
    throw error;
  }
}

export function meshDeformedPosition(
  runtimeContext: Pick<
    WorkerContext,
    | "positionLocal"
    | "isNeutralClipEffect"
    | "sin"
    | "float"
    | "vec3"
    | "createFilterRegionNodeCache"
    | "EffectColorBindings"
  >,
  effects: readonly ClipEffect[],
  _filterMasks = runtimeContext.createFilterRegionNodeCache(),
  bindings = new runtimeContext.EffectColorBindings(),
) {
  let displaced: any = runtimeContext.positionLocal;
  let active = false;
  for (const effect of effects) {
    if (!effect.enabled || runtimeContext.isNeutralClipEffect(effect) || effect.kind !== "meshDeform") continue;
    active = true;
    const angle = bindings.resolveScalar(effect, "angle", 0).mul(Math.PI / 180);
    const coordinate = displaced.x.mul(angle.cos()).add(displaced.y.mul(angle.sin()));
    const wave = runtimeContext
      .sin(
        coordinate
          .mul(bindings.resolveScalar(effect, "frequency", 2).max(0))
          .add(bindings.resolveScalar(effect, "phase", 0).mul(Math.PI / 180)),
      )
      .mul(bindings.resolveScalar(effect, "amount", 25).div(100));
    const regionMask = effect.filterRegion ? bindings.resolveRegion(effect, true) : runtimeContext.float(1);
    displaced = displaced.add(runtimeContext.vec3(angle.sin().negate(), angle.cos(), 0).mul(wave).mul(regionMask));
  }
  return active ? displaced : null;
}

export function needsDenseVisualGeometry(runtimeContext: Pick<WorkerContext, "isNeutralClipEffect">, clip: RenderClip) {
  return clip.effects.some(
    (effect) => effect.enabled && effect.kind === "meshDeform" && !runtimeContext.isNeutralClipEffect(effect),
  );
}

export function createVisualPlaneGeometry(
  runtimeContext: Pick<WorkerContext, "needsDenseVisualGeometry" | "THREE">,
  width: number,
  height: number,
  clip: RenderClip,
  offsetX = 0,
  offsetY = 0,
) {
  const dense = runtimeContext.needsDenseVisualGeometry(clip);
  const geometry = new runtimeContext.THREE.PlaneGeometry(width, height, dense ? 48 : 1, dense ? 27 : 1);
  if (offsetX || offsetY) geometry.translate(offsetX, offsetY, 0);
  geometry.userData.gfxDenseVisualGeometry = dense;
  return geometry;
}

export function refreshVisualMaterial(
  runtimeContext: Pick<
    WorkerContext,
    | "needsDenseVisualGeometry"
    | "fittedPlaneSize"
    | "createVisualPlaneGeometry"
    | "visualEffectSignature"
    | "createVisualMaterial"
  >,
  surface: VideoSurface | ImageSurface,
  clip: RenderClip,
) {
  const dense = runtimeContext.needsDenseVisualGeometry(clip);
  if (surface.mesh.geometry.userData.gfxDenseVisualGeometry !== dense) {
    const previousGeometry = surface.mesh.geometry;
    const fitted = runtimeContext.fittedPlaneSize(surface.aspect);
    surface.mesh.geometry = runtimeContext.createVisualPlaneGeometry(fitted.width, fitted.height, clip);
    previousGeometry.dispose();
    surface.cropSignature = "";
  }
  const signature = runtimeContext.visualEffectSignature(clip);
  if (surface.effectSignature === signature) {
    (surface.mesh.material.userData.gfxEffectColors as EffectColorBindings | undefined)?.update(
      clip.effects,
      clip.masks,
      clip.colorGrading,
    );
    return;
  }
  const previous = surface.mesh.material;
  surface.mesh.material = runtimeContext.createVisualMaterial(surface.texture, clip);
  surface.effectSignature = signature;
  previous.dispose();
}

export function ensureVideoSurface(
  runtimeContext: Pick<
    WorkerContext,
    | "videoSurfaces"
    | "removeVideoSurface"
    | "fittedPlaneSize"
    | "createVisualPlaneGeometry"
    | "THREE"
    | "createVisualMaterial"
    | "graphics"
    | "timelineRoots"
    | "visualEffectSignature"
    | "disposeVideoSurface"
    | "mediaBuffer"
    | "refreshVisualMaterial"
  >,
  clip: RenderClip,
  aspect: number,
) {
  let surface = runtimeContext.videoSurfaces.get(clip.id);
  if (surface && surface.assetId !== clip.assetId) {
    runtimeContext.removeVideoSurface(clip.id);
    surface = undefined;
  }
  if (!surface) {
    const assetId = clip.assetId!;
    surface = runtimeContext.mediaBuffer.instantiateSync<VideoSurface>(
      assetId,
      `three-video-surface:${clip.id}`,
      () => {
        const texture = new runtimeContext.THREE.VideoFrameTexture();
        texture.colorSpace = runtimeContext.THREE.SRGBColorSpace;
        texture.generateMipmaps = false;
        const material = runtimeContext.createVisualMaterial(texture, clip);
        const fitted = runtimeContext.fittedPlaneSize(aspect);
        const mesh = new runtimeContext.THREE.Mesh(
          runtimeContext.createVisualPlaneGeometry(fitted.width, fitted.height, clip),
          material,
        );
        mesh.name = `media:${clip.id}`;
        mesh.position.z = 2;
        mesh.renderOrder = 0;
        runtimeContext.graphics?.scene.add(mesh);
        runtimeContext.timelineRoots.set(clip.id, mesh);
        return {
          assetId,
          mesh,
          texture,
          frame: null,
          timestamp: -Infinity,
          requestedTime: -Infinity,
          aspect,
          effectSignature: runtimeContext.visualEffectSignature(clip),
          cropSignature: "",
        };
      },
      (value) => runtimeContext.disposeVideoSurface(clip.id, value),
    );
    runtimeContext.videoSurfaces.set(clip.id, surface);
  } else if (Math.abs(surface.aspect - aspect) > 0.001) {
    surface.mesh.geometry.dispose();
    const fitted = runtimeContext.fittedPlaneSize(aspect);
    surface.mesh.geometry = runtimeContext.createVisualPlaneGeometry(fitted.width, fitted.height, clip);
    surface.aspect = aspect;
    surface.cropSignature = "";
  }
  runtimeContext.refreshVisualMaterial(surface, clip);
  return surface;
}

export function applyVisualTransform(
  runtimeContext: Pick<
    WorkerContext,
    "THREE" | "isNeutralClipEffect" | "resolveVisualOpacity" | "updateVisualOpacityControl"
  >,
  mesh: THREE.Object3D,
  material: THREE.Material,
  clip: RenderClip,
) {
  let positionX = clip.positionX / 100;
  let positionY = -clip.positionY / 100;
  let scaleX = ((clip.scale / 100) * clip.scaleX) / 100;
  let scaleY = ((clip.scale / 100) * clip.scaleY) / 100;
  let rotation = -runtimeContext.THREE.MathUtils.degToRad(clip.rotation);
  for (const effect of clip.effects) {
    if (!effect.enabled || runtimeContext.isNeutralClipEffect(effect)) continue;
    if (effect.kind === "transform") {
      if (effect.filterRegion) continue;
      const localX = (effect.params.x ?? 0) / 100;
      const localY = -(effect.params.y ?? 0) / 100;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      positionX += (cos * localX - sin * localY) * scaleX;
      positionY += (sin * localX + cos * localY) * scaleY;
      const effectScale = (effect.params.scale ?? 100) / 100;
      scaleX *= effectScale;
      scaleY *= effectScale;
      rotation -= runtimeContext.THREE.MathUtils.degToRad(effect.params.rotation ?? 0);
    }
  }
  mesh.position.set(positionX, positionY, clip.positionZ / 100);
  mesh.rotation.z = rotation;
  mesh.scale.set(Math.max(0.001, scaleX), Math.max(0.001, scaleY), 1);
  mesh.renderOrder = 0;
  mesh.frustumCulled = !clip.effects.some(
    (effect) => effect.enabled && !runtimeContext.isNeutralClipEffect(effect) && effect.kind === "meshDeform",
  );
  runtimeContext.updateVisualOpacityControl(material, runtimeContext.resolveVisualOpacity(clip.opacity, clip.effects));
  material.transparent = Boolean(material.userData.gfxAlphaMasked) || material.opacity < 1;
  material.depthWrite = !material.userData.gfxAlphaMasked && material.opacity >= 1;
}

export function applyTextureCrop(
  runtimeContext: Pick<WorkerContext, "fittedPlaneSize" | "croppedPlaneGeometry" | "createVisualPlaneGeometry">,
  surface: VideoSurface | ImageSurface,
  clip: RenderClip,
  sourceWidth: number,
  sourceHeight: number,
) {
  const width = Math.max(1, sourceWidth);
  const height = Math.max(1, sourceHeight);
  const fitted = runtimeContext.fittedPlaneSize(surface.aspect);
  const crop = runtimeContext.croppedPlaneGeometry(width, height, fitted.width, fitted.height, {
    left: clip.cropLeft,
    right: clip.cropRight,
    top: clip.cropTop,
    bottom: clip.cropBottom,
  });
  const { left, right, top, bottom } = crop;
  const signature = `${width}:${height}:${left}:${right}:${top}:${bottom}`;
  // THREE-OPT: avoid replacing geometry or invalidating Texture.matrix when crop is unchanged.
  if (surface.cropSignature === signature) return;
  const previousGeometry = surface.mesh.geometry;
  surface.mesh.geometry = runtimeContext.createVisualPlaneGeometry(
    crop.width,
    crop.height,
    clip,
    crop.offsetX,
    crop.offsetY,
  );
  previousGeometry.dispose();
  surface.texture.offset.set(left / width, bottom / height);
  surface.texture.repeat.set(crop.repeatX, crop.repeatY);
  surface.cropSignature = signature;
}

export async function decodeVideoSurfaceSample(
  runtimeContext: Pick<WorkerContext, "SequentialSampleCursor">,
  surface: VideoSurface,
  runtime: MediaRuntime,
  requestedTime: number,
  sequential: boolean,
) {
  if (!runtime.videoSink) return null;
  if (!sequential) {
    surface.playbackCursor?.close();
    surface.playbackCursor = undefined;
    return runtime.videoSink.getSample(requestedTime);
  }
  surface.playbackCursor ??= new runtimeContext.SequentialSampleCursor<VideoSample>((startTimestamp) =>
    runtime.videoSink!.samples(startTimestamp)[Symbol.asyncIterator](),
  );
  return surface.playbackCursor.sampleAt(requestedTime);
}

export async function updateVideoSurfaces(
  runtimeContext: Pick<
    WorkerContext,
    | "removeVideoSurface"
    | "videoSurfaces"
    | "mediaRuntimes"
    | "ensureVideoSurface"
    | "clipSourceTime"
    | "decodeVideoSurfaceSample"
    | "reportedVideoClips"
    | "parkTimelineRoot"
    | "applyVisualTransform"
    | "applyTextureCrop"
  >,
  time: number,
  frame: RenderFrameIndex,
  mode: "seek" | "playback" | "export" = "seek",
  isCurrent: () => boolean = () => true,
) {
  const retiredFrames: VideoFrame[] = [];
  const samplesToClose: Array<Awaited<ReturnType<VideoSampleSink["getSample"]>>> = [];
  const readyClipIds: Array<{ clipId: string; timestamp: number }> = [];
  for (const id of runtimeContext.videoSurfaces.keys())
    if (!frame.videoIds.has(id)) runtimeContext.removeVideoSurface(id);

  // Keep a short look-ahead window resident instead of retaining a decoded
  // frame and GPU texture for every video in the project. Active requests are
  // grouped by asset: independent decoders run concurrently while requests
  // against the same MediaBunny sink remain ordered.
  const activeIds = new Set(frame.activeClips.map((clip) => clip.id));
  const requestsByAsset = new Map<
    string,
    Array<{
      clip: RenderClip;
      runtime: MediaRuntime;
      surface: VideoSurface;
      requestedTime: number;
      sequential: boolean;
    }>
  >();
  for (const clip of frame.residentClips) {
    if (!clip.assetId) continue;
    const runtime = runtimeContext.mediaRuntimes.get(clip.assetId);
    if (!runtime?.videoSink || !runtime.width || !runtime.height) continue;
    const surface = runtimeContext.ensureVideoSurface(clip, runtime.width / runtime.height);
    // Playback warmup is submitted after the visible frame, never in its decode barrier.
    if (mode === "playback" && !activeIds.has(clip.id)) continue;
    if (mode === "playback" && !clip.visible) continue;
    const requestedTime = activeIds.has(clip.id) ? runtimeContext.clipSourceTime(clip, time) : Math.max(0, clip.offset);
    if (surface.frame && Math.abs(surface.requestedTime - requestedTime) <= 0.000001) continue;
    const requests = requestsByAsset.get(clip.assetId) ?? [];
    requests.push({ clip, runtime, surface, requestedTime, sequential: mode !== "seek" && activeIds.has(clip.id) });
    requestsByAsset.set(clip.assetId, requests);
  }
  const decoded: Array<{
    clip: RenderClip;
    requestedTime: number;
    sample: Awaited<ReturnType<VideoSampleSink["getSample"]>>;
  }> = [];
  const results = await Promise.allSettled(
    [...requestsByAsset.values()].map(async (requests) => {
      requests.sort((left, right) => Number(activeIds.has(right.clip.id)) - Number(activeIds.has(left.clip.id)));
      for (const request of requests) {
        if (!isCurrent()) break;
        const sample = await runtimeContext
          .decodeVideoSurfaceSample(request.surface, request.runtime, request.requestedTime, request.sequential)
          .catch((error) => {
            if (mode === "export") throw error;
            return null;
          });
        decoded.push({ clip: request.clip, requestedTime: request.requestedTime, sample });
      }
    }),
  );
  const failure = results.find((result) => result.status === "rejected");
  if (!isCurrent()) {
    for (const { sample } of decoded) sample?.close();
    return { retiredFrames, readyClipIds, samplesToClose };
  }
  if (failure?.status === "rejected") {
    for (const { sample } of decoded) sample?.close();
    throw failure.reason;
  }
  for (const { clip, requestedTime, sample } of decoded) {
    if (!sample) continue;
    samplesToClose.push(sample);
    const surface = runtimeContext.ensureVideoSurface(clip, sample.displayWidth / sample.displayHeight);
    surface.requestedTime = requestedTime;
    if (Math.abs(surface.timestamp - sample.timestamp) <= 0.000001) continue;
    const decodedFrame = sample.toVideoFrame();
    if (surface.frame) retiredFrames.push(surface.frame);
    surface.frame = decodedFrame;
    surface.timestamp = sample.timestamp;
    surface.texture.setFrame(decodedFrame);
    if (!runtimeContext.reportedVideoClips.has(clip.id))
      readyClipIds.push({ clipId: clip.id, timestamp: sample.timestamp });
  }
  for (const surface of runtimeContext.videoSurfaces.values()) runtimeContext.parkTimelineRoot(surface.mesh);

  for (const clip of frame.activeClips) {
    const surface = runtimeContext.videoSurfaces.get(clip.id);
    if (!surface) continue;
    const requestedTime = runtimeContext.clipSourceTime(clip, time);
    if (!surface.frame || Math.abs(surface.requestedTime - requestedTime) > 0.000001) continue;
    surface.mesh.visible = clip.visible;
    runtimeContext.applyVisualTransform(surface.mesh, surface.mesh.material, clip);
    const frameWidth = Math.max(1, surface.frame?.displayWidth ?? 1);
    const frameHeight = Math.max(1, surface.frame?.displayHeight ?? 1);
    runtimeContext.applyTextureCrop(surface, clip, frameWidth, frameHeight);
  }
  return { retiredFrames, readyClipIds, samplesToClose };
}

export function removeImageSurface(
  runtimeContext: Pick<WorkerContext, "imageSurfaces" | "mediaBuffer" | "disposeImageSurface">,
  id: string,
) {
  const surface = runtimeContext.imageSurfaces.get(id);
  if (!surface) return;
  if (runtimeContext.mediaBuffer.releaseInstance(surface.assetId, `three-image-surface:${id}`)) return;
  runtimeContext.disposeImageSurface(id, surface);
}

export function disposeImageSurface(
  runtimeContext: Pick<WorkerContext, "imageSurfaces" | "timelineRoots">,
  id: string,
  surface: ImageSurface,
) {
  surface.texture.dispose();
  surface.mesh.geometry.dispose();
  surface.mesh.material.dispose();
  surface.mesh.removeFromParent();
  runtimeContext.imageSurfaces.delete(id);
  if (runtimeContext.timelineRoots.get(id) === surface.mesh) runtimeContext.timelineRoots.delete(id);
}

export function ensureImageSurface(
  runtimeContext: Pick<
    WorkerContext,
    | "imageSurfaces"
    | "removeImageSurface"
    | "THREE"
    | "createVisualMaterial"
    | "fittedPlaneSize"
    | "createVisualPlaneGeometry"
    | "graphics"
    | "timelineRoots"
    | "visualEffectSignature"
    | "disposeImageSurface"
    | "mediaBuffer"
    | "refreshVisualMaterial"
  >,
  clip: RenderClip,
  runtime: ImageRuntime,
) {
  let surface = runtimeContext.imageSurfaces.get(clip.id);
  const aspect = runtime.width / runtime.height;
  if (surface && surface.assetId !== clip.assetId) {
    runtimeContext.removeImageSurface(clip.id);
    surface = undefined;
  }
  if (!surface) {
    const assetId = clip.assetId!;
    surface = runtimeContext.mediaBuffer.instantiateSync<ImageSurface>(
      assetId,
      `three-image-surface:${clip.id}`,
      () => {
        const texture = new runtimeContext.THREE.Texture(runtime.bitmap);
        // Raster images may contain per-pixel alpha even at full clip opacity.
        // Keep this on the texture so material rebuilds preserve source blending.
        texture.userData.gfxSourceAlpha = true;
        texture.flipY = runtime.bitmapFlipY;
        texture.colorSpace = runtimeContext.THREE.SRGBColorSpace;
        texture.generateMipmaps = false;
        texture.needsUpdate = true;
        const material = runtimeContext.createVisualMaterial(texture, clip);
        const fitted = runtimeContext.fittedPlaneSize(aspect);
        const mesh = new runtimeContext.THREE.Mesh(
          runtimeContext.createVisualPlaneGeometry(fitted.width, fitted.height, clip),
          material,
        );
        mesh.name = `media:${clip.id}`;
        runtimeContext.graphics?.scene.add(mesh);
        runtimeContext.timelineRoots.set(clip.id, mesh);
        return {
          assetId,
          mesh,
          texture,
          aspect,
          effectSignature: runtimeContext.visualEffectSignature(clip),
          cropSignature: "",
        };
      },
      (value) => runtimeContext.disposeImageSurface(clip.id, value),
    );
    runtimeContext.imageSurfaces.set(clip.id, surface);
  }
  runtimeContext.refreshVisualMaterial(surface, clip);
  return surface;
}

export function updateImageSurfaces(
  runtimeContext: Pick<
    WorkerContext,
    | "removeImageSurface"
    | "imageSurfaces"
    | "imageRuntimes"
    | "ensureImageSurface"
    | "parkTimelineRoot"
    | "applyVisualTransform"
    | "applyTextureCrop"
    | "reportedImageObjectCount"
    | "send"
  >,
  frame: RenderFrameIndex,
) {
  let changed = false;
  for (const id of runtimeContext.imageSurfaces.keys())
    if (!frame.imageIds.has(id)) {
      runtimeContext.removeImageSurface(id);
      changed = true;
    }
  for (const clip of frame.residentClips) {
    if (!clip.assetId) continue;
    const runtime = runtimeContext.imageRuntimes.get(clip.assetId);
    if (!runtime) continue;
    const existed = runtimeContext.imageSurfaces.has(clip.id);
    runtimeContext.ensureImageSurface(clip, runtime);
    changed ||= !existed;
  }
  for (const surface of runtimeContext.imageSurfaces.values()) runtimeContext.parkTimelineRoot(surface.mesh);
  let activeCount = 0;
  for (const clip of frame.activeClips) {
    if (!clip.assetId) continue;
    const runtime = runtimeContext.imageRuntimes.get(clip.assetId);
    if (!runtime) continue;
    const surface = runtimeContext.ensureImageSurface(clip, runtime);
    surface.mesh.visible = clip.visible;
    runtimeContext.applyVisualTransform(surface.mesh, surface.mesh.material, clip);
    runtimeContext.applyTextureCrop(surface, clip, runtime.width, runtime.height);
    activeCount++;
  }
  if (runtimeContext.reportedImageObjectCount !== activeCount) {
    runtimeContext.reportedImageObjectCount = activeCount;
    runtimeContext.send({ type: "image-object-count", count: activeCount });
  }
  return changed;
}

export function applyColorContrast(_runtimeContext: Pick<WorkerContext, never>, color: THREE.Color, amount: number) {
  color.setRGB((color.r - 0.5) * amount + 0.5, (color.g - 0.5) * amount + 0.5, (color.b - 0.5) * amount + 0.5);
}

export function applyColorSaturation(_runtimeContext: Pick<WorkerContext, never>, color: THREE.Color, amount: number) {
  const gray = color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
  color.setRGB(gray + (color.r - gray) * amount, gray + (color.g - gray) * amount, gray + (color.b - gray) * amount);
}

export function applyColorGamma(_runtimeContext: Pick<WorkerContext, never>, color: THREE.Color, gamma: number) {
  const exponent = 1 / gamma;
  color.setRGB(Math.max(0, color.r) ** exponent, Math.max(0, color.g) ** exponent, Math.max(0, color.b) ** exponent);
}

export function removeParticleSurface(
  runtimeContext: Pick<WorkerContext, "particleSurfaces" | "timelineRoots">,
  id: string,
) {
  const surface = runtimeContext.particleSurfaces.get(id);
  if (!surface) return;
  surface.root.removeFromParent();
  surface.root.geometry.dispose();
  surface.material.dispose();
  runtimeContext.particleSurfaces.delete(id);
  if (runtimeContext.timelineRoots.get(id) === surface.root) runtimeContext.timelineRoots.delete(id);
}

export function ensureParticleSurface(
  runtimeContext: Pick<
    WorkerContext,
    | "particleSurfaces"
    | "removeParticleSurface"
    | "THREE"
    | "storage"
    | "uniform"
    | "instanceIndex"
    | "float"
    | "sin"
    | "cos"
    | "vec4"
    | "Fn"
    | "vertexIndex"
    | "graphics"
    | "timelineRoots"
  >,
  clip: RenderClip,
  renderer: THREE.WebGPURenderer,
) {
  const spec = clip.particleSystem!;
  const count = Math.max(1, Math.min(100_000, Math.floor(spec.count)));
  const gpu =
    (renderer.backend as THREE.WebGPURenderer["backend"] & { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  const signature = JSON.stringify([count, spec.size, spec.spread, spec.speed, gpu]);
  let surface = runtimeContext.particleSurfaces.get(clip.id);
  if (surface?.signature === signature) {
    surface.material.color.setHex(spec.color);
    return surface;
  }
  if (surface) runtimeContext.removeParticleSurface(clip.id);
  const geometry = new runtimeContext.THREE.BufferGeometry();
  const material = new runtimeContext.THREE.PointsNodeMaterial({
    color: spec.color,
    size: Math.max(0.001, spec.size),
    sizeAttenuation: true,
    transparent: clip.opacity < 100,
    depthTest: true,
    depthWrite: clip.opacity >= 100,
  });
  let positions: THREE.BufferAttribute | THREE.StorageBufferAttribute;
  let timeNode: any;
  let computeNode: any;
  if (gpu) {
    positions = new runtimeContext.THREE.StorageBufferAttribute(new Float32Array(count * 4), 4);
    const positionStorage = runtimeContext.storage(positions, "vec4", count);
    timeNode = runtimeContext.uniform(0);
    computeNode = runtimeContext
      .Fn(() => {
        const index = runtimeContext.float(runtimeContext.instanceIndex);
        const phase = index.mul(12.9898);
        const motion = timeNode.mul(spec.speed);
        const radius = runtimeContext.sin(index.mul(0.73).add(motion)).mul(0.5).add(0.5).mul(spec.spread);
        positionStorage
          .element(runtimeContext.instanceIndex)
          .assign(
            runtimeContext.vec4(
              runtimeContext.cos(phase.add(motion)).mul(radius),
              runtimeContext.sin(index.mul(0.37).add(motion.mul(1.7))).mul(spec.spread),
              runtimeContext.sin(phase.add(motion)).mul(radius),
              1,
            ),
          );
      })()
      .compute(count);
    material.positionNode = positionStorage.element(runtimeContext.vertexIndex).xyz;
    geometry.setAttribute("position", new runtimeContext.THREE.BufferAttribute(new Float32Array(count * 3), 3));
  } else {
    positions = new runtimeContext.THREE.BufferAttribute(new Float32Array(count * 3), 3);
    geometry.setAttribute("position", positions);
  }
  geometry.boundingSphere = new runtimeContext.THREE.Sphere(
    new runtimeContext.THREE.Vector3(),
    Math.max(0.001, spec.spread) * Math.sqrt(3),
  );
  const root = new runtimeContext.THREE.Points(geometry, material);
  root.name = `timeline:${clip.id}`;
  runtimeContext.graphics?.scene.add(root);
  runtimeContext.timelineRoots.set(clip.id, root);
  surface = { root, material, signature, gpu, positions, timeNode, computeNode };
  runtimeContext.particleSurfaces.set(clip.id, surface);
  return surface;
}

export function updateParticleSurfaces(
  runtimeContext: Pick<
    WorkerContext,
    | "removeParticleSurface"
    | "particleSurfaces"
    | "ensureParticleSurface"
    | "parkTimelineRoot"
    | "clipSourceTime"
    | "THREE"
    | "applyVisualTransform"
    | "activeParticleObjectCount"
    | "graphics"
  >,
  time: number,
  frame: RenderFrameIndex,
  renderer = runtimeContext.graphics?.renderer,
) {
  if (!renderer) return;
  for (const id of runtimeContext.particleSurfaces.keys())
    if (!frame.particleIds.has(id)) runtimeContext.removeParticleSurface(id);
  for (const clip of frame.residentClips) if (clip.particleSystem) runtimeContext.ensureParticleSurface(clip, renderer);
  for (const surface of runtimeContext.particleSurfaces.values()) runtimeContext.parkTimelineRoot(surface.root);
  let active = 0;
  for (const clip of frame.activeClips) {
    const spec = clip.particleSystem;
    if (!spec) continue;
    const surface = runtimeContext.ensureParticleSurface(clip, renderer);
    const localTime = runtimeContext.clipSourceTime(clip, time);
    if (surface.gpu) {
      surface.timeNode.value = localTime;
      renderer.compute(surface.computeNode);
    } else {
      const positions = surface.positions as THREE.BufferAttribute;
      for (let index = 0; index < positions.count; index++) {
        const phase = index * 12.9898;
        const motion = localTime * spec.speed;
        const radius = (Math.sin(index * 0.73 + motion) * 0.5 + 0.5) * spec.spread;
        positions.setXYZ(
          index,
          Math.cos(phase + motion) * radius,
          Math.sin(index * 0.37 + motion * 1.7) * spec.spread,
          Math.sin(phase + motion) * radius,
        );
      }
      positions.needsUpdate = true;
    }
    surface.root.visible = clip.visible;
    surface.root.layers.set(runtimeContext.THREE.MathUtils.clamp(clip.layer, 0, 31));
    runtimeContext.applyVisualTransform(surface.root, surface.material, clip);
    active++;
  }
  runtimeContext.activeParticleObjectCount = active;
}
