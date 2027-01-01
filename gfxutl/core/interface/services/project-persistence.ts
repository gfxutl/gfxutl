import type { FontFaceInfo } from "../../domain/editor-types";

import { combineFontCatalog } from "../../fonts/font-catalog";

import type { EditorState, MediaAsset } from "../../domain/editor-types";

import {
  loadAutosaveProject,
  loadHandleProjects,
  loadPluginDirectory,
  saveAutosaveProject,
  saveHandleProject,
} from "../../persistence/handle-project-store";
import { type ProjectDocument } from "../../project/project-document";

import { normalizeBackgroundSize } from "../../domain/composition-size";

import { translateCurrent as t } from "../../i18n/locale";

interface Host {
  getState(): EditorState;
  document(): ProjectDocument;
  update(patch: Partial<EditorState>): void;
  hydrateFonts(fonts: FontFaceInfo[]): void;
  registerFonts(): Promise<void>;
  reloadPlugin(id: string): Promise<unknown>;
  attachPluginDirectory(id: string, handle: FileSystemDirectoryHandle): void;
  assetPriority(id: string): number;
  restoreAsset(id: string, permission: boolean): Promise<unknown>;
  render(cache: boolean): void;
}
async function runWithConcurrency<T>(items: readonly T[], concurrency: number, task: (item: T) => Promise<unknown>) {
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, async () => {
    while (nextIndex < items.length) {
      const item = items[nextIndex++];
      try {
        await task(item);
      } catch {
        /* Each restore updates its own availability state. */
      }
    }
  });
  await Promise.all(workers);
}
function handleAssetSignature(asset: Omit<MediaAsset, "handle"> | MediaAsset) {
  return JSON.stringify([asset.name, asset.kind, asset.size, asset.lastModified, asset.sourcePath ?? null]);
}
export class ProjectPersistence {
  private generation = 0;
  constructor(private host: Host) {}
  persistenceTimer = 0;

  persistedHandleSignatures = new Map<string, string>();

  schedulePersistence() {
    window.clearTimeout(this.persistenceTimer);
    const generation = this.generation;
    this.persistenceTimer = window.setTimeout(() => {
      if (generation !== this.generation) return;
      const document = this.host.document();
      void saveAutosaveProject(document).catch(() => {
        /* Autosave may be unavailable in private browsing. */
      });
      for (const asset of this.host.getState().assets) {
        if (!asset.handle) continue;
        const signature = handleAssetSignature(asset);
        if (this.persistedHandleSignatures.get(asset.id) === signature) continue;
        void saveHandleProject(asset)
          .then(() => {
            if (generation !== this.generation) return;
            if (
              this.host
                .getState()
                .assets.some((item) => item.id === asset.id && handleAssetSignature(item) === signature)
            )
              this.persistedHandleSignatures.set(asset.id, signature);
          })
          .catch(() => {
            /* Editing remains available if handle persistence is blocked. */
          });
      }
    }, 200);
  }

  async restoreHandleProjects() {
    const generation = this.generation;
    try {
      const [records, autosave] = await Promise.all([loadHandleProjects(), loadAutosaveProject()]);
      if (generation !== this.generation) return;
      if (!records.length && !autosave) return;
      const handles = new Map(records.map((record) => [record.asset.id, record]));
      for (const record of records)
        if (record.version === 3)
          this.persistedHandleSignatures.set(record.asset.id, handleAssetSignature(record.asset));
      const assets = autosave
        ? autosave.assets.map((asset) => {
            const record = handles.get(asset.id);
            return record
              ? { ...asset, handle: record.handle, initHandle: record.initHandle, fileStatus: "loading" as const }
              : { ...asset, fileStatus: "missing" as const };
          })
        : records.map((record) => ({
            ...record.asset,
            handle: record.handle,
            initHandle: record.initHandle,
            fileStatus: "loading" as const,
          }));
      const clips = autosave?.clips ?? [
        ...new Map(records.flatMap((record) => record.clips ?? []).map((clip) => [clip.id, clip])).values(),
      ];
      const project =
        autosave ?? [...records].sort((a, b) => b.savedAt - a.savedAt).find((record) => record.project)?.project;
      this.host.hydrateFonts(project?.fonts ?? []);

      this.host.update({
        assets,
        clips,
        duration: project?.duration ?? this.host.getState().duration,
        markers: project?.markers ?? [],
        loopPlayback: project?.loopPlayback ?? false,
        projectName: project?.name ?? this.host.getState().projectName,
        fps: project?.fps ?? this.host.getState().fps,
        background: project?.background
          ? normalizeBackgroundSize(project.background, project.exportSettings)
          : this.host.getState().background,
        settings: project?.settings ?? this.host.getState().settings,
        exportSettings: project?.exportSettings ?? this.host.getState().exportSettings,
        fonts: combineFontCatalog(project?.fonts ?? [], this.host.getState().fonts),
        plugins: (project?.plugins ?? []).map((plugin) => ({
          ...plugin,
          moduleCount: 0,
          status: "error" as const,
          error: t(
            plugin.source
              ? "再読込でGitHubから復元できます"
              : "再利用するにはプラグインのディレクトリを選択してください",
          ),
        })),
        projectDirty: false,
      });

      // Cached project metadata is sufficient for the first UI and background
      // frame. File handles, decoders, fonts and plugins hydrate afterwards.
      this.host.render(true);
      void this.host.registerFonts();
      const prioritizedAssets = [...assets].sort(
        (left, right) => this.host.assetPriority(left.id) - this.host.assetPriority(right.id),
      );
      void runWithConcurrency(prioritizedAssets, 3, (asset) =>
        generation === this.generation ? this.host.restoreAsset(asset.id, false) : Promise.resolve(),
      ).then(() => {
        if (generation !== this.generation) return;
        this.host.update({ projectDirty: false });
        this.host.render(true);
        // Rewrites legacy per-handle v1/v2 records into the normalized v3
        // shape after the non-blocking restoration pass has completed.
        this.schedulePersistence();
      });
      void Promise.allSettled(
        (project?.plugins ?? []).map(async (plugin) => {
          if (plugin.source) {
            await this.host.reloadPlugin(plugin.id);
            return;
          }
          const directory = await loadPluginDirectory(plugin.id);
          if (generation !== this.generation || !directory) return;
          if ((await queryDirectoryReadPermission(directory)) !== "granted" || generation !== this.generation) return;
          this.host.attachPluginDirectory(plugin.id, directory);
          await this.host.reloadPlugin(plugin.id);
        }),
      ).then(() => {
        if (generation === this.generation) this.host.update({ projectDirty: false });
      });
    } catch {
      // IndexedDB or a persisted handle may be unavailable in private browsing.
    } finally {
    }
  }
  reset() {
    this.generation++;
    window.clearTimeout(this.persistenceTimer);
    this.persistedHandleSignatures.clear();
  }
}

async function queryDirectoryReadPermission(handle: FileSystemDirectoryHandle) {
  const permissionHandle = handle as FileSystemDirectoryHandle & {
    queryPermission?: (options: { mode: "read" }) => Promise<PermissionState>;
  };
  return permissionHandle.queryPermission ? permissionHandle.queryPermission({ mode: "read" }) : "prompt";
}
