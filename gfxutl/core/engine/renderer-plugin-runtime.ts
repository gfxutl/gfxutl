import { OwnedResources } from "./owned-resources";
import * as THREE from "three/webgpu";
import type { RendererPluginBundle, RendererPluginFrame, RendererPluginInfo } from "../plugins/plugin-types";

type RendererContext = {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.Camera;
};

type RendererPluginApi = {
  readonly version: 1;
  readonly three: typeof THREE;
  readonly renderer: THREE.WebGPURenderer | undefined;
  readonly scene: THREE.Scene | undefined;
  readonly camera: THREE.Camera | undefined;
  own<T extends { dispose(): void }>(resource: T): T;
  addObject(object: THREE.Object3D): void;
  removeObject(object: THREE.Object3D): void;
  requestRender(): void;
  log(...values: unknown[]): void;
};

type PluginDefinition = {
  activate?: (api: RendererPluginApi) => unknown | Promise<unknown>;
  onFrame?: (frame: RendererPluginFrame, api: RendererPluginApi) => unknown | Promise<unknown>;
  dispose?: () => unknown | Promise<unknown>;
};

type PluginInstance = {
  info: RendererPluginInfo;
  api: RendererPluginApi;
  objects: Set<THREE.Object3D>;
  resources: OwnedResources;
  onFrame?: PluginDefinition["onFrame"];
  dispose?: PluginDefinition["dispose"];
};

type RuntimeHost = {
  context(): RendererContext | undefined;
  requestRender(): void;
  state(info: RendererPluginInfo): void;
};

export class RendererPluginRuntime {
  private instances = new Map<string, PluginInstance>();
  private frameContext?: RendererContext;

  constructor(private host: RuntimeHost) {}

  async load(source: RendererPluginBundle) {
    await this.unload(source.id, false);
    const baseInfo: RendererPluginInfo = {
      id: source.id,
      name: source.name,
      version: source.version,
      entry: source.entry,
      status: "bundling",
      moduleCount: source.moduleCount,
      source: source.source,
    };
    this.host.state(baseInfo);
    const objects = new Set<THREE.Object3D>();
    const resources = new OwnedResources();
    try {
      const api = this.createApi(source.id, objects, resources);
      const exports = evaluatePluginBundle(source.code);
      const exported = (exports.default ?? exports.plugin ?? exports) as
        PluginDefinition | PluginDefinition["activate"];
      if (!exported || (typeof exported !== "function" && typeof exported !== "object"))
        throw new Error("既定exportはプラグインオブジェクトまたはactivate関数である必要があります");
      const definition: PluginDefinition = typeof exported === "function" ? { activate: exported } : exported;
      const activated = await definition.activate?.(api);
      const activation = activated && typeof activated === "object" ? (activated as PluginDefinition) : undefined;
      const dispose =
        typeof activated === "function"
          ? (activated as PluginDefinition["dispose"])
          : (activation?.dispose ?? definition.dispose);
      const info: RendererPluginInfo = {
        ...baseInfo,
        status: "active",
        bundleBytes: new TextEncoder().encode(source.code).byteLength,
      };
      this.instances.set(source.id, {
        info,
        api,
        objects,
        resources,
        onFrame: activation?.onFrame ?? definition.onFrame,
        dispose,
      });
      this.host.state(info);
      this.host.requestRender();
      return info;
    } catch (error) {
      releasePluginObjects(objects, this.host.context()?.scene);
      resources.dispose();
      const info: RendererPluginInfo = { ...baseInfo, status: "error", error: errorMessage(error) };
      this.host.state(info);
      return info;
    }
  }

  async unload(id: string, notify = true) {
    const instance = this.instances.get(id);
    if (!instance) return;
    this.instances.delete(id);
    try {
      await instance.dispose?.();
    } catch (error) {
      console.error(`[plugin:${id}] dispose`, error);
    }
    releasePluginObjects(instance.objects, this.host.context()?.scene);
    instance.resources.dispose();
    if (notify) this.host.requestRender();
  }

  async clear() {
    for (const id of [...this.instances.keys()]) await this.unload(id, false);
  }

  get hasFrameHooks() {
    for (const instance of this.instances.values()) if (instance.onFrame) return true;
    return false;
  }

  async runFrame(frame: RendererPluginFrame, context?: RendererContext) {
    this.frameContext = context;
    try {
      for (const instance of this.instances.values()) {
        if (!instance.onFrame) continue;
        try {
          await instance.onFrame(Object.freeze({ ...frame }), instance.api);
        } catch (error) {
          instance.info = { ...instance.info, status: "error", error: `onFrame: ${errorMessage(error)}` };
          instance.onFrame = undefined;
          this.host.state(instance.info);
        }
      }
    } finally {
      this.frameContext = undefined;
    }
  }

  private createApi(id: string, objects: Set<THREE.Object3D>, resources: OwnedResources): RendererPluginApi {
    const host = this.host;
    const context = () => this.frameContext ?? host.context();
    return Object.freeze({
      version: 1 as const,
      own: <T extends { dispose(): void }>(resource: T) => resources.own(resource),
      three: THREE,
      get renderer() {
        return context()?.renderer;
      },
      get scene() {
        return context()?.scene;
      },
      get camera() {
        return context()?.camera;
      },
      addObject(object: THREE.Object3D) {
        const scene = context()?.scene;
        if (!scene) throw new Error("レンダラーはまだ初期化されていません");
        object.userData.gfxutlPlugin = id;
        objects.add(object);
        scene.add(object);
      },
      removeObject(object: THREE.Object3D) {
        objects.delete(object);
        object.removeFromParent();
      },
      requestRender: () => host.requestRender(),
      log: (...values: unknown[]) => console.info(`[plugin:${id}]`, ...values),
    });
  }
}

function evaluatePluginBundle(code: string) {
  const load = new Function(`"use strict";\n${code}\nreturn __gfxutlPluginExports;`);
  const exports = load() as Record<string, unknown> | undefined;
  if (!exports || typeof exports !== "object") throw new Error("ESM exportをロードできませんでした");
  return exports;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error || "プラグインのロードに失敗しました");
}

/** Free plugin-owned meshes while preserving resources still used elsewhere in the scene. */
function releasePluginObjects(objects: Set<THREE.Object3D>, scene?: THREE.Scene) {
  const collect = (roots: Iterable<THREE.Object3D>) => {
    const resources = new Set<{ dispose(): void }>();
    for (const root of roots)
      root.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.geometry) resources.add(mesh.geometry);
        const skeleton = (object as THREE.SkinnedMesh).skeleton;
        if (skeleton) resources.add(skeleton);
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (!material) continue;
          resources.add(material);
          for (const value of Object.values(material)) if (value instanceof THREE.Texture) resources.add(value);
        }
      });
    return resources;
  };
  for (const object of objects) object.removeFromParent();
  const resources = collect(objects);
  const protectedResources = collect(scene ? [scene] : []);
  if (scene?.background instanceof THREE.Texture) protectedResources.add(scene.background);
  if (scene?.environment) protectedResources.add(scene.environment);
  for (const resource of resources) {
    if (protectedResources.has(resource)) continue;
    try {
      resource.dispose();
    } catch (error) {
      console.error("Plugin resource disposal failed", error);
    }
  }
  objects.clear();
}
