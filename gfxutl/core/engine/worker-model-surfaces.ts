import { ModelRuntime, ModelBoneRuntime, ModelSurface, ModelDeformGeometry, RenderFrameIndex } from "./worker-types";

import * as THREE from "three/webgpu";

import type { ClipEffect, RenderClip } from "../protocol/engine-protocol";

import type { WorkerContext } from "./worker-context";
export function removeModelSurface(
  runtimeContext: Pick<WorkerContext, "modelSurfaces" | "mediaBuffer" | "disposeModelSurface">,
  id: string,
) {
  const surface = runtimeContext.modelSurfaces.get(id);
  if (!surface) return;
  if (runtimeContext.mediaBuffer.releaseInstance(surface.assetId, `three-model-surface:${id}`)) return;
  runtimeContext.disposeModelSurface(id, surface);
}

export function disposeModelSurface(
  runtimeContext: Pick<WorkerContext, "modelSurfaces" | "timelineRoots">,
  id: string,
  surface: ModelSurface,
) {
  surface.mixer?.stopAllAction();
  surface.mixer?.uncacheRoot(surface.model);
  surface.materials.forEach((material) => material.dispose());
  surface.deformGeometries.forEach(({ geometry }) => geometry.dispose());
  const skeletons = new Set<THREE.Skeleton>();
  surface.model.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) skeletons.add((object as THREE.SkinnedMesh).skeleton);
  });
  for (const skeleton of skeletons) skeleton.dispose();
  surface.root.removeFromParent();
  runtimeContext.modelSurfaces.delete(id);
  if (runtimeContext.timelineRoots.get(id) === surface.root) runtimeContext.timelineRoots.delete(id);
}

export function ensureModelSurface(
  runtimeContext: Pick<
    WorkerContext,
    | "modelSurfaces"
    | "removeModelSurface"
    | "cloneSkinned"
    | "modelBonePath"
    | "THREE"
    | "graphics"
    | "timelineRoots"
    | "disposeModelSurface"
    | "mediaBuffer"
  >,
  clip: RenderClip,
  runtime: ModelRuntime,
) {
  let surface = runtimeContext.modelSurfaces.get(clip.id);
  if (surface && surface.assetId !== clip.assetId) {
    runtimeContext.removeModelSurface(clip.id);
    surface = undefined;
  }
  if (surface) return surface;
  const assetId = clip.assetId!;
  surface = runtimeContext.mediaBuffer.instantiateSync<ModelSurface>(
    assetId,
    `three-model-surface:${clip.id}`,
    () => {
      const model = runtimeContext.cloneSkinned(runtime.scene) as THREE.Group;
      const objects: THREE.Object3D[] = [];
      const materials: Array<THREE.Material & { color?: THREE.Color }> = [];
      const deformGeometries: ModelDeformGeometry[] = [];
      const bones = new Map<string, ModelBoneRuntime>();
      // THREE-OPT: flatten the cloned model once; frame updates no longer traverse its scene graph.
      model.traverse((object) => {
        objects.push(object);
        if ((object as THREE.Bone).isBone) {
          const bone = object as THREE.Bone;
          const path = runtimeContext.modelBonePath(bone, model);
          bones.set(path, {
            bone,
            position: bone.position.clone(),
            quaternion: bone.quaternion.clone(),
            scale: bone.scale.clone(),
          });
        }
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.geometry = mesh.geometry.clone();
        const position = mesh.geometry.getAttribute("position");
        if (position) {
          const basePositions = new Float32Array(position.count * 3);
          for (let index = 0; index < position.count; index++) {
            const offset = index * 3;
            basePositions[offset] = position.getX(index);
            basePositions[offset + 1] = position.getY(index);
            basePositions[offset + 2] = position.getZ(index);
          }
          deformGeometries.push({ geometry: mesh.geometry, position, basePositions });
        }
        if (Array.isArray(mesh.material)) mesh.material = mesh.material.map((material) => material.clone());
        else mesh.material = mesh.material.clone();
        const meshMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        meshMaterials.forEach((material) => {
          material.userData.gfxBaseOpacity = material.opacity;
          const color = (material as THREE.Material & { color?: THREE.Color }).color;
          if (color) material.userData.gfxBaseColor = color.getHex();
          materials.push(material as THREE.Material & { color?: THREE.Color });
        });
      });
      const root = new runtimeContext.THREE.Group();
      root.name = `timeline:${clip.id}`;
      root.add(model);
      runtimeContext.graphics?.scene.add(root);
      runtimeContext.timelineRoots.set(clip.id, root);
      const mixer = runtime.animations.length ? new runtimeContext.THREE.AnimationMixer(model) : undefined;
      return {
        assetId,
        root,
        model,
        mixer,
        actions: new Map(),
        animationSignature: "",
        duration: runtime.duration,
        bones,
        objects,
        materials,
        deformGeometries,
        deformSignature: "",
      };
    },
    (value) => runtimeContext.disposeModelSurface(clip.id, value),
  );
  runtimeContext.modelSurfaces.set(clip.id, surface);
  void runtimeContext.graphics?.precompile();
  return surface;
}

export function applyModelTransform(
  runtimeContext: Pick<
    WorkerContext,
    | "THREE"
    | "isNeutralClipEffect"
    | "modelTintScratch"
    | "applyModelColorGrading"
    | "modelEffectColorScratch"
    | "applyColorGamma"
    | "applyColorSaturation"
    | "applyColorContrast"
    | "applyModelMeshDeformation"
  >,
  surface: ModelSurface,
  clip: RenderClip,
) {
  let positionX = clip.positionX / 100;
  let positionY = -clip.positionY / 100;
  let scaleX = ((clip.scale / 100) * clip.scaleX) / 100;
  let scaleY = ((clip.scale / 100) * clip.scaleY) / 100;
  let rotationZ = -runtimeContext.THREE.MathUtils.degToRad(clip.rotation);
  let opacity = clip.opacity / 100;
  for (const effect of clip.effects) {
    // Imported glTF materials are not node materials. Never leak a regional
    // filter across the whole model when it cannot be composited per fragment.
    if (!effect.enabled || effect.filterRegion || runtimeContext.isNeutralClipEffect(effect)) continue;
    if (effect.kind === "transform") {
      positionX += (effect.params.x ?? 0) / 100;
      positionY -= (effect.params.y ?? 0) / 100;
      const effectScale = (effect.params.scale ?? 100) / 100;
      scaleX *= effectScale;
      scaleY *= effectScale;
      rotationZ -= runtimeContext.THREE.MathUtils.degToRad(effect.params.rotation ?? 0);
    }
  }
  surface.root.position.set(positionX, positionY, clip.positionZ / 100);
  surface.root.rotation.set(
    runtimeContext.THREE.MathUtils.degToRad(clip.rotationX),
    runtimeContext.THREE.MathUtils.degToRad(clip.rotationY),
    rotationZ,
  );
  surface.root.scale.set(Math.max(0.001, scaleX), Math.max(0.001, scaleY), Math.max(0.001, clip.scale / 100));
  surface.root.renderOrder = 0;
  surface.root.layers.set(runtimeContext.THREE.MathUtils.clamp(clip.layer, 0, 31));
  if (surface.appearanceClip === clip) return;
  surface.appearanceClip = clip;
  // THREE-OPT: operate on the flat Object3D/material arrays captured at instantiation.
  for (const object of surface.objects) object.renderOrder = 0;
  for (const material of surface.materials) {
    const color =
      material.color && material.userData.gfxBaseColor !== undefined
        ? runtimeContext.modelTintScratch.setHex(material.userData.gfxBaseColor)
        : undefined;
    let materialOpacity = opacity;
    const actionOrder = clip.propertyActionOrder ?? ["colorGrading", "effects"];
    for (const action of actionOrder) {
      if (action === "colorGrading" && color) runtimeContext.applyModelColorGrading(color, clip.colorGrading);
      if (action !== "effects") continue;
      for (const effect of clip.effects) {
        if (!effect.enabled || effect.filterRegion || runtimeContext.isNeutralClipEffect(effect)) continue;
        if (effect.kind === "opacity") materialOpacity *= (effect.params.amount ?? 100) / 100;
        else if (effect.kind === "brightness" && color)
          color.multiplyScalar(Math.max(0, 1 + (effect.params.amount ?? 0) / 100));
        else if (effect.kind === "tint" && color)
          color.multiply(
            runtimeContext.modelEffectColorScratch.setRGB(
              (effect.params.red ?? 100) / 100,
              (effect.params.green ?? 100) / 100,
              (effect.params.blue ?? 100) / 100,
            ),
          );
        else if (effect.kind === "contrast" && color)
          runtimeContext.applyColorContrast(color, Math.max(0, 1 + (effect.params.amount ?? 0) / 100));
        else if (effect.kind === "saturation" && color)
          runtimeContext.applyColorSaturation(color, Math.max(0, (effect.params.amount ?? 100) / 100));
        else if (effect.kind === "gamma" && color)
          runtimeContext.applyColorGamma(color, Math.max(0.01, (effect.params.amount ?? 100) / 100));
        else if (effect.kind === "hue" && color) color.offsetHSL((effect.params.angle ?? 0) / 360, 0, 0);
        else if (effect.kind === "chromaKey" && color) {
          const key = runtimeContext.modelEffectColorScratch.setRGB(
            (effect.params.red ?? 0) / 100,
            (effect.params.green ?? 100) / 100,
            (effect.params.blue ?? 0) / 100,
          );
          const distanceToKey = Math.hypot(color.r - key.r, color.g - key.g, color.b - key.b);
          const threshold = Math.max(0, (effect.params.threshold ?? 20) / 100);
          const softness = Math.max(0.001, (effect.params.softness ?? 10) / 100);
          materialOpacity *= runtimeContext.THREE.MathUtils.smoothstep(distanceToKey, threshold, threshold + softness);
        }
      }
    }
    material.opacity = runtimeContext.THREE.MathUtils.clamp(
      (material.userData.gfxBaseOpacity ?? 1) * materialOpacity,
      0,
      1,
    );
    material.transparent = material.userData.gfxSvgMaterial === true || material.opacity < 1;
    if (material.color && color) material.color.copy(color);
  }
  runtimeContext.applyModelMeshDeformation(surface, clip.effects);
}

export function applyModelColorGrading(
  runtimeContext: Pick<
    WorkerContext,
    "isNeutralColorGrading" | "THREE" | "modelEffectColorScratch" | "applyColorContrast" | "applyColorSaturation"
  >,
  color: THREE.Color,
  grading: RenderClip["colorGrading"],
) {
  if (runtimeContext.isNeutralColorGrading(grading)) return;
  const temperature = runtimeContext.THREE.MathUtils.clamp(grading.temperature / 100, -1, 1);
  const tint = runtimeContext.THREE.MathUtils.clamp(grading.tint / 100, -1, 1);
  color.multiplyScalar(2 ** runtimeContext.THREE.MathUtils.clamp(grading.exposure, -10, 10));
  color.multiply(
    runtimeContext.modelEffectColorScratch.setRGB(
      1 + temperature * 0.18 + tint * 0.04,
      1 - tint * 0.1,
      1 - temperature * 0.18 + tint * 0.04,
    ),
  );
  color.r = Math.max(
    0,
    (color.r + grading.liftRed / 500) ** (1 / Math.max(0.1, 1 + grading.gammaRed / 100)) *
      Math.max(0, 1 + grading.gainRed / 100),
  );
  color.g = Math.max(
    0,
    (color.g + grading.liftGreen / 500) ** (1 / Math.max(0.1, 1 + grading.gammaGreen / 100)) *
      Math.max(0, 1 + grading.gainGreen / 100),
  );
  color.b = Math.max(
    0,
    (color.b + grading.liftBlue / 500) ** (1 / Math.max(0.1, 1 + grading.gammaBlue / 100)) *
      Math.max(0, 1 + grading.gainBlue / 100),
  );
  runtimeContext.applyColorContrast(color, Math.max(0, 1 + grading.contrast / 100));
  runtimeContext.applyColorSaturation(color, Math.max(0, 1 + grading.saturation / 100));
  color.offsetHSL(grading.hue / 360, 0, 0);
  const fade = runtimeContext.THREE.MathUtils.clamp(grading.fade / 100, 0, 1);
  color.multiplyScalar(1 - fade * 0.16).addScalar(fade * 0.12);
}

export function applyModelMeshDeformation(
  runtimeContext: Pick<WorkerContext, "isNeutralClipEffect" | "THREE">,
  surface: ModelSurface,
  effects: readonly ClipEffect[],
) {
  const deformations = effects.filter(
    (effect) =>
      effect.enabled &&
      !runtimeContext.isNeutralClipEffect(effect) &&
      effect.kind === "meshDeform" &&
      !effect.filterRegion,
  );
  const signature = JSON.stringify(deformations);
  if (signature === surface.deformSignature) return;
  surface.deformSignature = signature;
  for (const target of surface.deformGeometries) {
    const { position, basePositions } = target;
    for (let index = 0; index < position.count; index++) {
      const offset = index * 3;
      let x = basePositions[offset];
      let y = basePositions[offset + 1];
      const z = basePositions[offset + 2];
      for (const effect of deformations) {
        const angle = runtimeContext.THREE.MathUtils.degToRad(effect.params.angle ?? 0);
        const coordinate = x * Math.cos(angle) + y * Math.sin(angle);
        const displacement =
          (Math.sin(
            coordinate * Math.max(0, effect.params.frequency ?? 2) +
              runtimeContext.THREE.MathUtils.degToRad(effect.params.phase ?? 0),
          ) *
            (effect.params.amount ?? 25)) /
          100;
        x -= Math.sin(angle) * displacement;
        y += Math.cos(angle) * displacement;
      }
      position.setXYZ(index, x, y, z);
    }
    position.needsUpdate = true;
    if (target.geometry.getAttribute("normal")) target.geometry.computeVertexNormals();
    target.geometry.computeBoundingBox();
    target.geometry.computeBoundingSphere();
  }
}

export function updateModelSurfaces(
  runtimeContext: Pick<
    WorkerContext,
    | "removeModelSurface"
    | "modelSurfaces"
    | "modelRuntimes"
    | "ensureModelSurface"
    | "parkTimelineRoot"
    | "applyModelTransform"
    | "clipSourceTime"
    | "evaluateModelAnimation"
    | "applyModelBonePoses"
    | "activeModelObjectCount"
  >,
  time: number,
  frame: RenderFrameIndex,
) {
  for (const id of runtimeContext.modelSurfaces.keys())
    if (!frame.modelIds.has(id)) runtimeContext.removeModelSurface(id);
  for (const clip of frame.residentClips) {
    if (!clip.assetId) continue;
    const runtime = runtimeContext.modelRuntimes.get(clip.assetId);
    if (runtime) runtimeContext.ensureModelSurface(clip, runtime);
  }
  for (const surface of runtimeContext.modelSurfaces.values()) runtimeContext.parkTimelineRoot(surface.root);
  let active = 0;
  for (const clip of frame.activeClips) {
    if (!clip.assetId) continue;
    const runtime = runtimeContext.modelRuntimes.get(clip.assetId);
    if (!runtime) continue;
    const surface = runtimeContext.ensureModelSurface(clip, runtime);
    surface.root.visible = clip.visible;
    runtimeContext.applyModelTransform(surface, clip);
    const animationTime = runtimeContext.clipSourceTime(clip, time);
    runtimeContext.evaluateModelAnimation(surface, clip, runtime, animationTime);
    runtimeContext.applyModelBonePoses(surface, clip);
    active++;
  }
  runtimeContext.activeModelObjectCount = active;
}

export function modelAnimationLayers(
  _runtimeContext: Pick<WorkerContext, never>,
  clip: RenderClip,
  runtime: ModelRuntime,
) {
  if (clip.modelAnimationLayers) return clip.modelAnimationLayers;
  const animation = runtime.animations.find((item) => item.name === clip.modelAnimation) ?? runtime.animations[0];
  return animation
    ? [
        {
          id: "legacy",
          animation: animation.name,
          enabled: true,
          weight: 1,
          timeScale: 1,
          offset: 0,
          loop: "repeat" as const,
          additive: false,
        },
      ]
    : [];
}

export function evaluateModelAnimation(
  runtimeContext: Pick<WorkerContext, "modelAnimationLayers" | "THREE" | "modelAnimationLayerTime">,
  surface: ModelSurface,
  clip: RenderClip,
  runtime: ModelRuntime,
  time: number,
) {
  for (const rest of surface.bones.values()) {
    rest.bone.position.copy(rest.position);
    rest.bone.quaternion.copy(rest.quaternion);
    rest.bone.scale.copy(rest.scale);
  }
  if (!surface.mixer) return;
  const layers = runtimeContext.modelAnimationLayers(clip, runtime);
  const signature = JSON.stringify(
    layers.map(({ id, animation, enabled, loop, additive }) => [id, animation, enabled, loop, additive]),
  );
  if (signature !== surface.animationSignature) {
    for (const action of surface.actions.values()) {
      action.stop();
      surface.mixer.uncacheAction(action.getClip(), surface.model);
    }
    surface.actions.clear();
    for (const layer of layers) {
      if (!layer.enabled) continue;
      const source = runtime.animations.find((animation) => animation.name === layer.animation);
      if (!source) continue;
      const animation = layer.additive ? runtimeContext.THREE.AnimationUtils.makeClipAdditive(source.clone()) : source;
      const action = surface.mixer.clipAction(animation).reset().play();
      action.clampWhenFinished = layer.loop === "once";
      action.setLoop(
        layer.loop === "once"
          ? runtimeContext.THREE.LoopOnce
          : layer.loop === "pingpong"
            ? runtimeContext.THREE.LoopPingPong
            : runtimeContext.THREE.LoopRepeat,
        Infinity,
      );
      surface.actions.set(layer.id, action);
    }
    surface.animationSignature = signature;
  }
  for (const layer of layers) {
    const action = surface.actions.get(layer.id);
    if (!action) continue;
    const duration = Math.max(0, action.getClip().duration);
    action.enabled = layer.enabled && layer.weight > 0;
    action.setEffectiveWeight(runtimeContext.THREE.MathUtils.clamp(layer.weight, 0, 1));
    action.time = runtimeContext.modelAnimationLayerTime((time + layer.offset) * layer.timeScale, duration, layer.loop);
  }
  surface.mixer.update(0);
}

export function modelAnimationLayerTime(
  runtimeContext: Pick<WorkerContext, "THREE">,
  time: number,
  duration: number,
  loop: "once" | "repeat" | "pingpong",
) {
  if (duration <= 0) return Math.max(0, time);
  if (loop === "once") return runtimeContext.THREE.MathUtils.clamp(time, 0, duration);
  const cycle = Math.floor(time / duration);
  const wrapped = ((time % duration) + duration) % duration;
  return loop === "pingpong" && Math.abs(cycle) % 2 === 1 ? duration - wrapped : wrapped;
}

export function applyModelBonePoses(
  runtimeContext: Pick<WorkerContext, "bonePoseVector" | "THREE" | "bonePoseEuler" | "bonePoseQuaternion">,
  surface: ModelSurface,
  clip: RenderClip,
) {
  for (const [path, pose] of Object.entries(clip.modelBonePoses ?? {})) {
    const target = surface.bones.get(path);
    if (!target) continue;
    target.bone.position.add(runtimeContext.bonePoseVector.set(...pose.position));
    runtimeContext.bonePoseEuler.set(
      runtimeContext.THREE.MathUtils.degToRad(pose.rotation[0]),
      runtimeContext.THREE.MathUtils.degToRad(pose.rotation[1]),
      runtimeContext.THREE.MathUtils.degToRad(pose.rotation[2]),
    );
    target.bone.quaternion.multiply(runtimeContext.bonePoseQuaternion.setFromEuler(runtimeContext.bonePoseEuler));
    target.bone.scale.multiply(runtimeContext.bonePoseVector.set(...pose.scale));
  }
}

export function modelBonePath(_runtimeContext: Pick<WorkerContext, never>, bone: THREE.Bone, root: THREE.Object3D) {
  const parts: string[] = [];
  for (let current: THREE.Object3D | null = bone; current && current !== root; current = current.parent) {
    const label = current.name || current.type;
    const siblings = current.parent?.children.filter((item) => (item.name || item.type) === label) ?? [current];
    const suffix = siblings.length > 1 ? ` [${siblings.indexOf(current) + 1}]` : "";
    parts.unshift(`${label}${suffix}`);
  }
  return parts.join("/") || bone.name || bone.type;
}

export function collectModelBoneNames(runtimeContext: Pick<WorkerContext, "modelBonePath">, root: THREE.Object3D) {
  const names: string[] = [];
  root.traverse((object) => {
    if ((object as THREE.Bone).isBone) names.push(runtimeContext.modelBonePath(object as THREE.Bone, root));
  });
  return names;
}

export function disposeModelRuntime(runtimeContext: Pick<WorkerContext, "THREE">, runtime: ModelRuntime) {
  const textures = new Set<THREE.Texture>();
  runtime.scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof runtimeContext.THREE.Texture) textures.add(value);
      }
      material.dispose();
    }
  });
  for (const texture of textures) {
    texture.dispose();
    (texture.image as ImageBitmap | undefined)?.close?.();
  }
  runtime.scene.clear();
}
