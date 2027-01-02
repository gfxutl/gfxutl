import type { ModuleProperties, ModulePropertyValues } from "./module-properties";
import type * as THREE from "../rendering/three-library";
import type * as TSL from "three/tsl";
import type { GeometrySpec, SceneObjectSpec } from "../domain/render-types";

export type ModuleCapability = "renderer" | "object" | "effect";
export type ModuleStatus = "loading" | "bundling" | "active" | "error";
export interface GitHubModuleSource {
  kind: "github";
  repository: string;
  ref: string;
  path: string;
}
export interface GfxutlModuleManifest {
  apiVersion?: 1;
  entry?: string;
  /** Legacy entry point, accepted when entry is absent. */
  renderer?: string;
  capabilities?: ModuleCapability[];
}
export interface ModuleReference {
  moduleId: string;
  exportId: string;
}
export interface ModuleParameter {
  default: number;
  label?: string;
  min?: number;
  max?: number;
  step?: number;
}
export interface ModuleContributionInfo {
  id: string;
  name: string;
  /** Declarative controls, defaults, validation and storage bindings owned by the module. */
  properties?: ModuleProperties;
  /** Legacy numeric-only contract. */
  parameters?: Record<string, ModuleParameter>;
}
export interface ModuleFile {
  path: string;
  source: string;
}
export interface ModulePackage {
  id: string;
  name: string;
  version?: string;
  entry: string;
  files: ModuleFile[];
  manifest?: GfxutlModuleManifest;
  source?: GitHubModuleSource;
}
export interface ModuleBundle extends Omit<ModulePackage, "files"> {
  moduleCount: number;
  code: string;
}
export interface ModuleInfo extends Omit<ModuleBundle, "code"> {
  status: ModuleStatus;
  bundleBytes?: number;
  error?: string;
  objects?: ModuleContributionInfo[];
  effects?: ModuleContributionInfo[];
}
export interface ModuleFrame {
  time: number;
  fps: number;
  mode: "realtime" | "playback" | "export" | "still";
}
export interface ModuleApi {
  readonly version: 1;
  readonly three: typeof THREE;
  readonly tsl: typeof TSL;
  readonly renderer: THREE.WebGPURenderer | undefined;
  readonly scene: THREE.Scene | undefined;
  readonly camera: THREE.Camera | undefined;
  own<T extends { dispose(): void }>(resource: T): T;
  addObject(object: THREE.Object3D): void;
  removeObject(object: THREE.Object3D): void;
  requestRender(): void;
  log(...values: unknown[]): void;
}
export type ModuleLibraries = Pick<ModuleApi, "three" | "tsl">;
export type GeometryResolver = (spec: GeometrySpec) => Promise<THREE.BufferGeometry>;
export interface ModuleObjectDefinition extends ModuleContributionInfo {
  createGeometry(
    spec: GeometrySpec,
    resolveGeometry: GeometryResolver,
    api: ModuleLibraries,
  ): THREE.BufferGeometry | Promise<THREE.BufferGeometry>;
  /** May return the supplied object, a replacement, or a hierarchy containing it. */
  createObject?(context: {
    object: THREE.Object3D;
    geometry: THREE.BufferGeometry;
    material: THREE.Material;
    spec: SceneObjectSpec;
    api: ModuleLibraries;
    own<T extends { dispose(): void }>(resource: T): T;
  }): THREE.Object3D;
}
export interface ModuleEffectDefinition extends ModuleContributionInfo {
  changesAlpha?: boolean;
  /** Whether sampling must read the output of all preceding stack entries. */
  offscreen?: boolean;
  apply(context: {
    input: THREE.Node;
    coordinates: THREE.Node;
    texel: THREE.Node;
    sample(coordinates: THREE.Node): THREE.Node;
    params: Readonly<Record<string, number>>;
    values: Readonly<ModulePropertyValues>;
    scalar(parameter: string, fallback: number): THREE.Node;
    api: ModuleApi;
    own<T extends { dispose(): void }>(resource: T): T;
  }): THREE.Node;
}
export interface ModuleActivation {
  onFrame?(frame: ModuleFrame, api: ModuleApi): unknown | Promise<unknown>;
  dispose?(): unknown | Promise<unknown>;
}
/** The default ESM export. One module can supply objects, effects and renderer hooks. */
export interface ModuleDefinition extends ModuleActivation {
  apiVersion: 1;
  objects?: readonly ModuleObjectDefinition[];
  effects?: readonly ModuleEffectDefinition[];
  activate?(
    api: ModuleApi,
  ): void | ModuleActivation | (() => unknown) | Promise<void | ModuleActivation | (() => unknown)>;
}
