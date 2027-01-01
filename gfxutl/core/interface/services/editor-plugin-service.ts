import type { EditorState } from "../../domain/editor-types";

import { EngineClient } from "../engine-client";

import { removePluginDirectory, savePluginDirectory } from "../../persistence/handle-project-store";

import { readRendererPluginPackage } from "../../plugins/plugin-package";
import { bundleRendererPlugin } from "../../plugins/plugin-bundler";
import { githubPluginId, readGitHubRendererPluginPackage, resolveGitHubPluginSource } from "../../plugins/plugin-cdn";
import type { RendererPluginPackage } from "../../plugins/plugin-types";
import { translateCurrent as t } from "../../i18n/locale";

interface Host {
  getState(): EditorState;
  engine: EngineClient;
  update(patch: Partial<EditorState>): void;
  persist(): void;
  notify(message: string): void;
}
export function upsertPlugin(plugins: EditorState["plugins"], plugin: EditorState["plugins"][number]) {
  const index = plugins.findIndex((item) => item.id === plugin.id);
  if (index < 0) return [...plugins, plugin];
  return plugins.map((item, itemIndex) => (itemIndex === index ? plugin : item));
}
export class EditorPluginService {
  private generation = 0;
  constructor(private host: Host) {}
  pluginDirectories = new Map<string, FileSystemDirectoryHandle>();

  pluginLoads = new Map<string, AbortController>();

  async activateRendererPluginPackage(plugin: RendererPluginPackage, signal?: AbortSignal) {
    const generation = this.generation;
    signal?.throwIfAborted();
    if (signal && !this.host.getState().plugins.some((item) => item.id === plugin.id))
      throw new DOMException("Plugin load canceled", "AbortError");
    this.host.update({
      plugins: upsertPlugin(this.host.getState().plugins, {
        id: plugin.id,
        name: plugin.name,
        version: plugin.version,
        entry: plugin.entry,
        source: plugin.source,
        status: "bundling",
        moduleCount: plugin.files.length,
      }),
    });
    const bundle = await bundleRendererPlugin(plugin, signal);
    if (generation !== this.generation) throw new DOMException("Project changed", "AbortError");
    signal?.throwIfAborted();
    const loaded = await this.host.engine.loadRendererPlugin(bundle);
    if (generation !== this.generation) throw new DOMException("Project changed", "AbortError");
    signal?.throwIfAborted();
    this.host.update({ plugins: upsertPlugin(this.host.getState().plugins, loaded) });
    this.host.persist();
    return loaded;
  }

  loadGitHubRendererPlugin = async (repository: string, ref = "", path = "") => {
    let id: string | undefined;
    let operation: AbortController | undefined;
    try {
      const source = resolveGitHubPluginSource(repository, ref, path);
      id = githubPluginId(source);
      this.pluginLoads.get(id)?.abort();
      operation = new AbortController();
      this.pluginLoads.set(id, operation);
      const previous = this.host.getState().plugins.find((plugin) => plugin.id === id);
      this.host.update({
        plugins: upsertPlugin(this.host.getState().plugins, {
          id,
          name: previous?.name ?? source.repository,
          version: previous?.version,
          entry: previous?.entry ?? "package.json",
          source,
          status: "loading",
          moduleCount: 0,
        }),
      });
      const plugin = await readGitHubRendererPluginPackage(source, { signal: operation.signal });
      const loaded = await this.activateRendererPluginPackage(plugin, operation.signal);
      if (loaded.status === "active") this.host.notify(t("{name} を読み込みました", { name: loaded.name }));
      return loaded.status === "active";
    } catch (error) {
      if (operation?.signal.aborted || (error as DOMException).name === "AbortError") return false;
      const message = error instanceof Error ? error.message : t("プラグインを読み込めませんでした");
      const current = this.host.getState().plugins.find((plugin) => plugin.id === id);
      if (current) {
        this.host.update({
          plugins: upsertPlugin(this.host.getState().plugins, { ...current, status: "error", error: message }),
        });
        this.host.persist();
      }
      this.host.notify(message);
      return false;
    } finally {
      if (id && this.pluginLoads.get(id) === operation) this.pluginLoads.delete(id);
    }
  };

  loadRendererPlugin = async () => {
    const generation = this.generation;
    const pickDirectory = window.showDirectoryPicker;
    if (!pickDirectory) {
      this.host.notify(t("このブラウザはディレクトリ選択に対応していません"));
      return;
    }
    let pendingPlugin: Awaited<ReturnType<typeof readRendererPluginPackage>> | undefined;
    try {
      const directory = await pickDirectory({ mode: "read" });
      const plugin = (pendingPlugin = await readRendererPluginPackage(directory));
      if (generation !== this.generation) return;
      this.pluginDirectories.set(plugin.id, directory);
      await savePluginDirectory(plugin.id, directory).catch(() => {
        /* The plugin remains active for this session. */
      });
      if (generation !== this.generation) return;
      const loaded = await this.activateRendererPluginPackage(plugin);
      if (loaded.status === "active") this.host.notify(t("{name} を読み込みました", { name: loaded.name }));
      else this.host.notify(`${loaded.name}: ${loaded.error ?? t("プラグインを読み込めませんでした")}`);
    } catch (error) {
      if (generation !== this.generation || (error as DOMException).name === "AbortError") return;
      if (pendingPlugin)
        this.host.update({
          plugins: upsertPlugin(this.host.getState().plugins, {
            id: pendingPlugin.id,
            name: pendingPlugin.name,
            version: pendingPlugin.version,
            entry: pendingPlugin.entry,
            status: "error",
            moduleCount: pendingPlugin.files.length,
            error: error instanceof Error ? error.message : t("プラグインを読み込めませんでした"),
          }),
        });
      if ((error as DOMException).name !== "AbortError")
        this.host.notify(error instanceof Error ? error.message : t("プラグインを読み込めませんでした"));
    }
  };

  reloadRendererPlugin = async (pluginId: string) => {
    const generation = this.generation;
    const source = this.host.getState().plugins.find((plugin) => plugin.id === pluginId)?.source;
    if (source) return this.loadGitHubRendererPlugin(source.repository, source.ref, source.path);
    const directory = this.pluginDirectories.get(pluginId);
    if (!directory) {
      this.host.notify(t("このプラグインのディレクトリをもう一度選択してください"));
      return;
    }
    try {
      const plugin = await readRendererPluginPackage(directory);
      if (generation !== this.generation) return;
      const loaded = await this.activateRendererPluginPackage({ ...plugin, id: pluginId });
      if (loaded.status === "active") this.host.notify(t("{name} を再読み込みしました", { name: loaded.name }));
    } catch (error) {
      if (generation !== this.generation || (error as DOMException).name === "AbortError") return;
      const current = this.host.getState().plugins.find((plugin) => plugin.id === pluginId);
      if (current)
        this.host.update({
          plugins: upsertPlugin(this.host.getState().plugins, {
            ...current,
            status: "error",
            error: error instanceof Error ? error.message : t("プラグインを再読み込みできませんでした"),
          }),
        });
      this.host.notify(error instanceof Error ? error.message : t("プラグインを再読み込みできませんでした"));
    }
  };

  removeRendererPlugin = (pluginId: string) => {
    this.pluginLoads.get(pluginId)?.abort();
    this.pluginLoads.delete(pluginId);
    this.host.engine.unloadRendererPlugin(pluginId);
    this.pluginDirectories.delete(pluginId);
    void removePluginDirectory(pluginId).catch(() => undefined);
    this.host.update({ plugins: this.host.getState().plugins.filter((plugin) => plugin.id !== pluginId) });
    this.host.persist();
  };
  reset() {
    this.generation++;
    for (const operation of this.pluginLoads.values()) operation.abort();
    this.pluginLoads.clear();
    this.pluginDirectories.clear();
  }
  dispose() {
    this.reset();
  }
}
