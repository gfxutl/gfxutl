import * as THREE from "three/webgpu";
import { uniform } from "three/tsl";
import type { ClipEffect } from "../protocol/engine-protocol";
import { isNeutralClipEffect } from "./effect-optimization";

type Rgb = [number, number, number];
const scalarParameters: Partial<Record<ClipEffect["kind"], string>> = { brightness: "amount", contrast: "amount", saturation: "amount", gamma: "amount", hue: "angle", monochrome: "amount", invert: "amount", opacity: "amount" };
const colorParameter = /^(source|target|start|end)?(red|green|blue)$/;

/** Keep an enabled tint in the graph even when its current color is white. */
export function isShaderEffect(effect: ClipEffect) {
  return effect.enabled && (effect.kind === "tint" || !isNeutralClipEffect(effect));
}

export function shaderEffectStructure(effects: readonly ClipEffect[]) {
  return effects.filter(isShaderEffect).map((effect) => ({
    ...effect,
    params: Object.fromEntries(Object.entries(effect.params).filter(([key]) => !colorParameter.test(key) && key !== scalarParameters[effect.kind])),
  }));
}

function scalarUniform() { return uniform(0); }

function rgbUniform() { return uniform(new THREE.Vector3()); }

/** RGB edits update GPU uniforms without replacing the effect's shader nodes. */
export class EffectColorBindings {
  private scalars = new Map<string, { effectId: string; parameter: string; fallback: number; node: ReturnType<typeof scalarUniform> }>();
  private bindings = new Map<string, { effectId: string; prefix: string; fallback: Rgb; node: ReturnType<typeof rgbUniform> }>();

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
    if (!binding) { binding = { effectId: effect.id, parameter, fallback, node: uniform(fallback) }; this.scalars.set(key, binding); }
    binding.node.value = effect.params[parameter] ?? fallback;
    return binding.node;
  };

  update(effects: readonly ClipEffect[]) {
    const byId = new Map(effects.map((effect) => [effect.id, effect]));
    for (const binding of this.scalars.values()) { const effect = byId.get(binding.effectId); if (effect) binding.node.value = effect.params[binding.parameter] ?? binding.fallback; }
    for (const binding of this.bindings.values()) {
      const effect = byId.get(binding.effectId);
      if (effect) this.setColor(binding, effect);
    }
  }

  private setColor(binding: { prefix: string; fallback: Rgb; node: ReturnType<typeof rgbUniform> }, effect: ClipEffect) {
    binding.node.value.set(
      (effect.params[`${binding.prefix}red`] ?? binding.fallback[0]) / 100,
      (effect.params[`${binding.prefix}green`] ?? binding.fallback[1]) / 100,
      (effect.params[`${binding.prefix}blue`] ?? binding.fallback[2]) / 100,
    );
  }
}
