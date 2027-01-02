import type { ClipEffect, TimelineClip } from "../domain/editor-types";
import type { ModuleInfo, ModuleContributionInfo } from "./module-types";
import { BUILT_IN_OBJECT_PROPERTIES } from "./built-in-objects";
import { BUILT_IN_EFFECT_PROPERTIES } from "./built-in-effects";
import { contributionProperties } from "./module-properties";

export function objectContribution(
  clip: TimelineClip,
  modules: readonly ModuleInfo[],
): ModuleContributionInfo | undefined {
  const kind = clip.kind === "title" ? (clip.textMode === "2d" ? "text2d" : "text") : (clip.geometry?.kind ?? "box");
  if (kind !== "module") return BUILT_IN_OBJECT_PROPERTIES[kind];
  const reference = clip.geometry?.module;
  return modules
    .find((module) => module.id === reference?.moduleId)
    ?.objects?.find((object) => object.id === reference?.exportId);
}
export function objectProperties(clip: TimelineClip, modules: readonly ModuleInfo[]) {
  const contribution = objectContribution(clip, modules);
  return contribution ? contributionProperties(contribution, "object") : {};
}
export function effectProperties(effect: ClipEffect, modules: readonly ModuleInfo[]) {
  const contribution =
    effect.kind === "module"
      ? modules
          .find((module) => module.id === effect.module.moduleId)
          ?.effects?.find((item) => item.id === effect.module.exportId)
      : BUILT_IN_EFFECT_PROPERTIES[effect.kind];
  return contribution ? contributionProperties(contribution, "effect") : {};
}
