import { validateModuleProperties } from "./module-properties";
import type {
  GfxutlModuleManifest,
  ModuleContributionInfo,
  ModuleDefinition,
  ModuleParameter,
  ModuleCapability,
} from "./module-types";

export function readModuleManifest(value: unknown): GfxutlModuleManifest | undefined {
  if (value === undefined) return undefined;
  const manifest = record(value, "gfxutl");
  if (manifest.apiVersion !== undefined && manifest.apiVersion !== 1) throw new Error("Unsupported gfxutl.apiVersion");
  for (const key of Object.keys(manifest))
    if (!["apiVersion", "entry", "renderer", "capabilities"].includes(key))
      throw new Error(`Unknown gfxutl property: ${key}`);
  for (const key of ["entry", "renderer"])
    if (manifest[key] !== undefined && (typeof manifest[key] !== "string" || !(manifest[key] as string).trim()))
      throw new Error(`Invalid gfxutl.${key}`);
  if (
    manifest.capabilities !== undefined &&
    (!Array.isArray(manifest.capabilities) ||
      new Set(manifest.capabilities).size !== manifest.capabilities.length ||
      manifest.capabilities.some((kind) => !["renderer", "object", "effect"].includes(kind)))
  )
    throw new Error("Invalid gfxutl.capabilities");
  return manifest as GfxutlModuleManifest;
}

export function validateModuleDefinition(value: unknown, manifest?: GfxutlModuleManifest): ModuleDefinition {
  const definition = record(value, "default export");
  if (definition.apiVersion !== 1) throw new Error("Module default export must declare apiVersion: 1");
  for (const key of ["activate", "onFrame", "dispose"])
    if (definition[key] !== undefined && typeof definition[key] !== "function")
      throw new Error(`Invalid module ${key}`);
  for (const kind of ["objects", "effects"] as const) {
    const contributions = definition[kind];
    if (contributions === undefined) continue;
    if (!Array.isArray(contributions)) throw new Error(`Module ${kind} must be an array`);
    const ids = new Set<string>();
    for (const value of contributions) {
      const item = record(value, kind);
      if (typeof item.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(item.id) || ids.has(item.id))
        throw new Error(`Invalid or duplicate ${kind} id: ${item.id}`);
      ids.add(item.id);
      if (typeof item.name !== "string" || !item.name.trim()) throw new Error(`Invalid ${kind} name`);
      validateModuleParameters(item.parameters);
      validateModuleProperties(item.properties);
      const method = kind === "objects" ? "createGeometry" : "apply";
      if (typeof item[method] !== "function") throw new Error(`${kind}.${item.id} must define ${method}()`);
      if (item.createObject !== undefined && typeof item.createObject !== "function")
        throw new Error("Invalid createObject");
      for (const flag of ["changesAlpha", "offscreen"])
        if (item[flag] !== undefined && typeof item[flag] !== "boolean") throw new Error(`Invalid ${flag}`);
    }
  }
  const typed = definition as unknown as ModuleDefinition;
  const actual: ModuleCapability[] = [
    ...(typed.activate || typed.onFrame || typed.dispose ? ["renderer" as const] : []),
    ...(typed.objects?.length ? ["object" as const] : []),
    ...(typed.effects?.length ? ["effect" as const] : []),
  ];
  if (!actual.length) throw new Error("Module must define an object, an effect or renderer hooks");
  if (
    manifest?.capabilities &&
    (actual.length !== manifest.capabilities.length || actual.some((kind) => !manifest.capabilities!.includes(kind)))
  )
    throw new Error("Module capabilities do not match package.json gfxutl.capabilities");
  return typed;
}

export function moduleContributionInfo(item: ModuleContributionInfo): ModuleContributionInfo {
  return {
    id: item.id,
    name: item.name,
    ...(item.parameters ? { parameters: structuredClone(item.parameters) } : {}),
    ...(item.properties ? { properties: structuredClone(item.properties) } : {}),
  };
}

export function moduleParameterValues(
  parameters: Record<string, ModuleParameter> = {},
  values: Record<string, unknown> = {},
) {
  const result: Record<string, number> = Object.fromEntries(
    Object.entries(parameters).map(([key, value]) => [key, value.default]),
  );
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(parameters, key) || typeof value !== "number" || !Number.isFinite(value))
      throw new Error(`Invalid module parameter: ${key}`);
    result[key] = value;
  }
  return result;
}
function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid ${label}`);
  return value as Record<string, unknown>;
}
function validateModuleParameters(value: unknown) {
  if (value === undefined) return;
  for (const [key, entry] of Object.entries(record(value, "parameters"))) {
    const parameter = record(entry, `parameters.${key}`);
    if (
      !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) ||
      typeof parameter.default !== "number" ||
      !Number.isFinite(parameter.default)
    )
      throw new Error(`Invalid parameter ${key}`);
    for (const field of ["min", "max", "step"])
      if (
        parameter[field] !== undefined &&
        (typeof parameter[field] !== "number" || !Number.isFinite(parameter[field]))
      )
        throw new Error(`Invalid parameter ${key}.${field}`);
    if (parameter.label !== undefined && typeof parameter.label !== "string")
      throw new Error(`Invalid parameter ${key}.label`);
    const { min, max, step } = parameter as unknown as ModuleParameter;
    if (
      (min !== undefined && parameter.default < min) ||
      (max !== undefined && parameter.default > max) ||
      (step !== undefined && step <= 0)
    )
      throw new Error(`Invalid range for parameter ${key}`);
  }
}
