import * as THREE from "three/webgpu";
import { uniform } from "three/tsl";
import type { ClipEffect, ClipMask, ColorGradingSpec } from "../protocol/engine-protocol";
import { createAnimatedFilterRegion } from "./filter-region-nodes";
import { isNeutralClipEffect } from "./effect-optimization";

type Rgb = [number, number, number];
const scalarParameters: Partial<Record<ClipEffect["kind"], string[]>> = {
  brightness: ["amount"],
  contrast: ["amount"],
  saturation: ["amount"],
  gamma: ["amount"],
  hue: ["angle"],
  monochrome: ["amount"],
  invert: ["amount"],
  opacity: ["amount"],
  blur: ["radius", "amount"],
  boundaryBlur: ["radius", "amount"],
  lensBlur: ["radius"],
  directionalBlur: ["radius", "angle"],
  radialBlur: ["centerX", "centerY", "amount"],
  emission: ["radius", "threshold", "amount"],
  glow: ["radius", "threshold", "amount"],
  outline: ["width", "opacity"],
  shadow: ["angle", "distance", "blur", "opacity"],
  meshDeform: ["angle", "frequency", "phase", "amount"],
};
const colorParameter = /^(source|target|start|end)?(red|green|blue)$/;

/** Keep an enabled tint in the graph even when its current color is white. */
export function isShaderEffect(effect: ClipEffect) {
  return effect.enabled && (effect.kind === "tint" || !isNeutralClipEffect(effect));
}

export function shaderEffectStructure(effects: readonly ClipEffect[]) {
  return effects.filter(isShaderEffect).map((effect) => ({
    ...effect,
    filterRegion: effect.filterRegion ? true : undefined,
    params: Object.fromEntries(
      Object.entries(effect.params).filter(
        ([key]) =>
          (effect.kind === "module" || !colorParameter.test(key)) && !scalarParameters[effect.kind]?.includes(key),
      ),
    ),
  }));
}

function scalarUniform() {
  return uniform(0);
}

function rgbUniform() {
  return uniform(new THREE.Vector3());
}

/** RGB edits update GPU uniforms without replacing the effect's shader nodes. */
export function maskStructure(masks: readonly ClipMask[]) {
  return masks
    .filter((mask) => mask.enabled)
    .map(({ id, shape, mode, inverted, sourceAssetId, sourceChannel }) => ({
      id,
      shape,
      mode,
      inverted,
      sourceAssetId,
      sourceChannel,
    }));
}

export class EffectColorBindings {
  private regions = new Map<string, ReturnType<typeof createAnimatedFilterRegion>>();
  resolveRegion = (effect: ClipEffect, vertex = false): any => {
    let binding = this.regions.get(effect.id);
    if (!binding) {
      binding = createAnimatedFilterRegion(effect.filterRegion!);
      this.regions.set(effect.id, binding);
    }
    return vertex ? binding.vertex : binding.fragment;
  };
  private fields = new Map<
    string,
    {
      kind: "mask" | "grading";
      id: string;
      parameter: string;
      fallback: number;
      node: ReturnType<typeof scalarUniform>;
    }
  >();
  resolveMask = (mask: ClipMask, parameter: string, fallback: number) =>
    this.field("mask", mask.id, parameter, (mask as unknown as Record<string, number>)[parameter], fallback);
  resolveGrading = (grading: ColorGradingSpec, parameter: string, fallback = 0) =>
    this.field("grading", "", parameter, (grading as unknown as Record<string, number>)[parameter], fallback);
  private field(kind: "mask" | "grading", id: string, parameter: string, value: number, fallback: number) {
    const key = `${kind}:${id}:${parameter}`;
    let field = this.fields.get(key);
    if (!field) {
      field = { kind, id, parameter, fallback, node: uniform(value ?? fallback) };
      this.fields.set(key, field);
    }
    return field.node;
  }
  private scalars = new Map<
    string,
    { effectId: string; parameter: string; fallback: number; node: ReturnType<typeof scalarUniform> }
  >();
  private bindings = new Map<
    string,
    { effectId: string; prefix: string; fallback: Rgb; node: ReturnType<typeof rgbUniform> }
  >();

  resolve = (effect: ClipEffect, prefix: string, fallback: Rgb) => {
    const key = `${effect.id}:${prefix}`;
    let binding = this.bindings.get(key);
    if (!binding) {
      binding = { effectId: effect.id, prefix, fallback, node: rgbUniform() };
      this.bindings.set(key, binding);
    }
    this.setColor(binding, effect);
    return binding.node;
  };

  resolveScalar = (effect: ClipEffect, parameter: string, fallback: number) => {
    const key = `${effect.id}:${parameter}`;
    let binding = this.scalars.get(key);
    if (!binding) {
      binding = { effectId: effect.id, parameter, fallback, node: uniform(fallback) };
      this.scalars.set(key, binding);
    }
    binding.node.value = effect.params[parameter] ?? fallback;
    return binding.node;
  };

  update(effects: readonly ClipEffect[], masks: readonly ClipMask[] = [], grading?: ColorGradingSpec) {
    for (const field of this.fields.values()) {
      const value = field.kind === "grading" ? grading : masks.find((mask) => mask.id === field.id);
      if (value) field.node.value = (value as unknown as Record<string, number>)[field.parameter] ?? field.fallback;
    }
    const byId = new Map(effects.map((effect) => [effect.id, effect]));
    for (const [id, binding] of this.regions) {
      const region = byId.get(id)?.filterRegion;
      if (region) binding.update(region);
    }
    for (const binding of this.scalars.values()) {
      const effect = byId.get(binding.effectId);
      if (effect) binding.node.value = effect.params[binding.parameter] ?? binding.fallback;
    }
    for (const binding of this.bindings.values()) {
      const effect = byId.get(binding.effectId);
      if (effect) this.setColor(binding, effect);
    }
  }

  private setColor(
    binding: { prefix: string; fallback: Rgb; node: ReturnType<typeof rgbUniform> },
    effect: ClipEffect,
  ) {
    binding.node.value.set(
      (effect.params[`${binding.prefix}red`] ?? binding.fallback[0]) / 100,
      (effect.params[`${binding.prefix}green`] ?? binding.fallback[1]) / 100,
      (effect.params[`${binding.prefix}blue`] ?? binding.fallback[2]) / 100,
    );
  }
}
