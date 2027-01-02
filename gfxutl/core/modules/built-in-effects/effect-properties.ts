import type { ModuleProperties } from "../module-properties";

export function defineEffectProperties<const D extends Record<string, number>>(
  id: string,
  name: string,
  group: string,
  defaults: D,
  properties: ModuleProperties,
) {
  return { id, name, labelKey: name, group, defaults, properties };
}
