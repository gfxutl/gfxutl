import { S3ConnectionDialog } from "./media/s3-connection-dialog";
import { ExplorerGridCard, GridAssetCard, ExplorerRow, AssetRow, GridLoadMore } from "./media/cards";

import {
  ExplorerNode,
  readDirectory,
  readExplorerFile,
  canLoadDirectory,
  readExplorerDirectory,
  createS3RootNode,
  createRootNode,
  updateNode,
  findNode,
  findNodeTrail,
  filterTree,
  buildFallbackTree,
  sortNodes,
  createUniqueFile,
  pickDirectoryFiles,
  queryDirectoryPermission,
  requestDirectoryPermission,
  isSupported,
  isGfxText,
} from "./media/explorer-model";
import { Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Tab, TabList } from "@fluentui/react-components";
import { Input } from "./ui/fields";
import {
  ArrowLeft16Regular as ArrowLeft,
  ArrowReset20Regular as RotateCcw,
  Cloud16Regular as Cloud,
  Dismiss16Regular as X,
  DocumentAdd16Regular as FileAdd,
  FolderOpen16Regular as FolderOpen,
  Grid16Regular as Grid2X2,
  HardDrive16Regular as HardDrive,
  Search16Regular as Search,
  TextFont16Regular as TextFont,
  TextBulletListTree16Regular as ListTree,
} from "@fluentui/react-icons";
import { Suspense } from "react";
import { Button } from "./ui/button";
import { Tooltip } from "./ui/tooltip";

import { Document16Regular as File } from "@fluentui/react-icons";
import { lazy, useEffect, useMemo, useRef, useState } from "react";
import { StreamTarget } from "mediabunny";
import { shallowEqual, useEditor } from "../core/interface";

import { clearMediaDirectory, loadMediaDirectory, saveMediaDirectory } from "../core/persistence/handle-project-store";

import { useI18n } from "../core/i18n";
import { recordingFileName, recordingMimeType, type RecordingSettings } from "../core/interface/recording-settings";
import type { RecordingDestination } from "../core/interface/recording-session";
import { S3MediaSource, type S3ConnectionSettings } from "../core/interface/s3-media-source";

const RecordingPanel = lazy(() => import("./recording-panel").then((module) => ({ default: module.RecordingPanel })));
const ExportPanel = lazy(() => import("./export-panel").then((module) => ({ default: module.ExportPanel })));
const SettingsPanel = lazy(() => import("./settings-panel").then((module) => ({ default: module.SettingsPanel })));
const PluginPanel = lazy(() => import("./plugin-panel").then((module) => ({ default: module.PluginPanel })));

export function MediaPanel() {
  const { state, controller } = useEditor(
    (value) => ({
      assets: value.assets,
      leftPanelTab: value.leftPanelTab,
      playing: value.playing,
      selectedAssetId: value.selectedAssetId,
    }),
    shallowEqual,
  );
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"tree" | "grid">(() => {
    try {
      return localStorage.getItem("gfxutl:media-view") === "grid" ? "grid" : "tree";
    } catch {
      return "tree";
    }
  });
  const [root, setRoot] = useState<ExplorerNode | null>(null);
  const [currentDirectoryId, setCurrentDirectoryId] = useState<string | null>(null);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [directoryMenuOpen, setDirectoryMenuOpen] = useState(false);
  const [s3DialogOpen, setS3DialogOpen] = useState(false);
  const [gridLimit, setGridLimit] = useState(120);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const importingPaths = useRef(new Set<string>());
  const assetsByPath = useMemo(
    () => new Map(state.assets.filter((asset) => asset.sourcePath).map((asset) => [asset.sourcePath!, asset])),
    [state.assets],
  );
  const standaloneAssets = useMemo(
    () => state.assets.filter((asset) => !asset.sourcePath && asset.name.toLowerCase().includes(query.toLowerCase())),
    [state.assets, query],
  );
  useEffect(() => {
    let cancelled = false;
    void loadMediaDirectory()
      .then(async (handle) => {
        if (!handle || cancelled) return;
        const permission = await queryDirectoryPermission(handle);
        const nextRoot = { ...createRootNode(handle, permission !== "granted"), loading: permission === "granted" };
        if (!cancelled) {
          setRoot(nextRoot);
          setCurrentDirectoryId(nextRoot.id);
        }
        if (permission === "granted")
          nextRoot.children = await readDirectory(handle, nextRoot.path, (children) => {
            if (!cancelled) setRoot({ ...nextRoot, children, loading: true });
          });
        if (!cancelled) setRoot({ ...nextRoot, loading: false });
      })
      .catch(() => {
        /* IndexedDB or a saved handle may be unavailable. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const source = root?.source;
    return () => {
      controller.clearExplorerFiles();
      source?.dispose();
    };
  }, [root?.id, controller]);

  const openLocalDirectory = async () => {
    setDirectoryError(null);
    try {
      if (window.showDirectoryPicker) {
        const handle = await window.showDirectoryPicker({ mode: "readwrite" });
        const nextRoot = createRootNode(handle, false);
        nextRoot.loading = true;
        setRoot(nextRoot);
        setCurrentDirectoryId(nextRoot.id);
        const children = await readDirectory(handle, nextRoot.path, (partial) =>
          setRoot({ ...nextRoot, children: partial, loading: true }),
        );
        setRoot({ ...nextRoot, children, loading: false });
        await saveMediaDirectory(handle).catch(() => {
          /* Some private contexts cannot persist handles. */
        });
      } else {
        const files = await pickDirectoryFiles();
        const nextRoot = buildFallbackTree(files, t("選択フォルダ"));
        setRoot(nextRoot);
        setCurrentDirectoryId(nextRoot.id);
      }
    } catch (error) {
      if ((error as DOMException).name !== "AbortError") setDirectoryError(t("フォルダを開けませんでした"));
    }
  };

  const openS3Directory = async (settings: S3ConnectionSettings) => {
    setDirectoryError(null);
    const source = new S3MediaSource(settings);
    const nextRoot = createS3RootNode(source);
    nextRoot.source = source;
    nextRoot.loading = true;
    const children = await readExplorerDirectory(nextRoot);
    nextRoot.children = children;
    nextRoot.loading = false;
    setRoot(nextRoot);
    setCurrentDirectoryId(nextRoot.id);
    await clearMediaDirectory().catch(() => undefined);
  };

  const refreshDirectory = async () => {
    if (!root) return;
    const directory = findNode(root, currentDirectoryId) ?? root;
    if (!canLoadDirectory(directory)) return;
    setRoot((current) =>
      current ? updateNode(current, directory.id, (item) => ({ ...item, loading: true })) : current,
    );
    try {
      const children = await readExplorerDirectory(directory);
      setRoot((current) =>
        current
          ? updateNode(current, directory.id, (item) => ({
              ...item,
              children,
              expanded: true,
              loading: false,
              accessRequired: false,
            }))
          : current,
      );
      setDirectoryError(null);
    } catch (cause) {
      setRoot((current) =>
        current
          ? updateNode(current, directory.id, (item) => ({
              ...item,
              loading: false,
              accessRequired: item.handle?.kind === "directory",
            }))
          : current,
      );
      setDirectoryError(cause instanceof Error ? cause.message : t("フォルダを開けませんでした"));
    }
  };

  const closeDirectory = async () => {
    setRoot(null);
    setCurrentDirectoryId(null);
    setDirectoryError(null);
    await clearMediaDirectory();
  };

  const toggleDirectory = async (node: ExplorerNode) => {
    if (node.loading) return;
    if (node.accessRequired && node.handle?.kind === "directory") {
      const permission = await requestDirectoryPermission(node.handle);
      if (permission !== "granted") return;
    }
    if (node.children) {
      setRoot((current) =>
        current
          ? updateNode(current, node.id, (item) => ({ ...item, expanded: !item.expanded, accessRequired: false }))
          : current,
      );
      return;
    }
    if (!canLoadDirectory(node)) return;
    setRoot((current) =>
      current ? updateNode(current, node.id, (item) => ({ ...item, expanded: true, loading: true })) : current,
    );
    try {
      const children = await readExplorerDirectory(node);
      setRoot((current) =>
        current
          ? updateNode(current, node.id, (item) => ({
              ...item,
              children,
              expanded: true,
              loading: false,
              accessRequired: false,
            }))
          : current,
      );
      setDirectoryError(null);
    } catch (cause) {
      setRoot((current) =>
        current
          ? updateNode(current, node.id, (item) => ({
              ...item,
              loading: false,
              accessRequired: item.handle?.kind === "directory",
            }))
          : current,
      );
      setDirectoryError(cause instanceof Error ? cause.message : t("フォルダを開けませんでした"));
    }
  };

  const importNode = async (node: ExplorerNode) => {
    if (!isSupported(node.name) || importingPaths.current.has(node.path))
      return assetsByPath.get(node.path)?.id ?? null;
    const existing = assetsByPath.get(node.path);
    if (existing?.fileStatus === "ready") {
      controller.selectAsset(existing.id);
      return existing.id;
    }
    importingPaths.current.add(node.path);
    try {
      const handle = node.handle?.kind === "file" ? node.handle : undefined;
      const file = await readExplorerFile(node);
      if (!file) return null;
      controller.stageExplorerFile(node.path, file, handle, node.loadFile);
      return await controller.importMediaFile(file, handle, node.path);
    } finally {
      importingPaths.current.delete(node.path);
    }
  };

  const openGfxTextNode = async (node: ExplorerNode) => {
    if (!isGfxText(node.name)) return;
    try {
      const handle = node.handle?.kind === "file" ? node.handle : undefined;
      const file = await readExplorerFile(node);
      if (!file) return;
      const { openGfxTextEditor, parseGfxTextDocument } = await import("../core/interface/gfxtext-document");
      openGfxTextEditor({
        id: node.path,
        name: node.name,
        path: node.path,
        handle,
        document: parseGfxTextDocument(await file.text()),
      });
    } catch (cause) {
      setDirectoryError(cause instanceof Error ? cause.message : t("3D Textファイルを開けませんでした"));
    }
  };

  const openGridDirectory = async (node: ExplorerNode) => {
    if (node.kind !== "directory" || node.loading) return;
    if (node.accessRequired && node.handle?.kind === "directory") {
      const permission = await requestDirectoryPermission(node.handle);
      if (permission !== "granted") return;
    }
    if (!node.children && canLoadDirectory(node)) {
      setRoot((current) => (current ? updateNode(current, node.id, (item) => ({ ...item, loading: true })) : current));
      try {
        const children = await readExplorerDirectory(node);
        setRoot((current) =>
          current
            ? updateNode(current, node.id, (item) => ({ ...item, children, loading: false, accessRequired: false }))
            : current,
        );
        setDirectoryError(null);
      } catch (cause) {
        setRoot((current) =>
          current
            ? updateNode(current, node.id, (item) => ({
                ...item,
                loading: false,
                accessRequired: item.handle?.kind === "directory",
              }))
            : current,
        );
        setDirectoryError(cause instanceof Error ? cause.message : t("フォルダを開けませんでした"));
        return;
      }
    }
    setCurrentDirectoryId(node.id);
  };

  const changeView = (next: "tree" | "grid") => {
    setView(next);
    try {
      localStorage.setItem("gfxutl:media-view", next);
    } catch {
      /* Storage may be unavailable. */
    }
  };

  const visibleRoot = useMemo(() => (root ? filterTree(root, query.trim().toLowerCase()) : null), [query, root]);
  const currentDirectory = root ? (findNode(root, currentDirectoryId) ?? root) : null;
  const directoryTrail = root && currentDirectory ? findNodeTrail(root, currentDirectory.id) : [];
  const gridChildren = (currentDirectory?.children ?? []).filter(
    (node) => !query || node.name.toLowerCase().includes(query.toLowerCase()),
  );
  const visibleGridChildren = gridChildren.slice(0, gridLimit);

  useEffect(() => {
    setGridLimit(120);
  }, [currentDirectoryId, query]);

  const registerRecordedFile = async (
    directory: ExplorerNode,
    handle: FileSystemFileHandle,
    name: string,
    mimeType: string,
  ) => {
    const sourcePath = `${directory.path}/${name}`;
    const created: ExplorerNode = { id: sourcePath, name, path: sourcePath, kind: "file", handle };
    setRoot((current) =>
      current
        ? updateNode(current, directory.id, (node) => ({
            ...node,
            expanded: true,
            children: sortNodes([...(node.children ?? []).filter((item) => item.name !== name), created]),
          }))
        : current,
    );
    const recorded = await handle.getFile();
    const file = new globalThis.File([recorded], recorded.name, {
      type: mimeType,
      lastModified: recorded.lastModified,
    });
    await controller.importMediaFile(file, handle, sourcePath);
    return file;
  };

  const writableRecordingDirectory = async () => {
    const directory = currentDirectory ?? root;
    if (!directory?.handle || directory.handle.kind !== "directory")
      throw new Error(t("書き込み可能なメディアフォルダを開いてください"));
    const permission = await queryDirectoryPermission(directory.handle);
    if (permission !== "granted" && (await requestDirectoryPermission(directory.handle)) !== "granted")
      throw new Error(t("フォルダへの書き込みが許可されていません"));
    return { directory, handle: directory.handle };
  };

  const createTextDocument = async () => {
    setCreateMenuOpen(false);
    setDirectoryError(null);
    try {
      const target = await writableRecordingDirectory();
      const { handle, name } = await createUniqueFile(
        target.handle,
        target.directory.children ?? [],
        "text.gfxtext.json",
      );
      const writable = await handle.createWritable();
      const { createGfxTextDocument, serializeGfxTextDocument } = await import("../core/interface/gfxtext-document");
      await writable.write(serializeGfxTextDocument(createGfxTextDocument()));
      await writable.close();
      const sourcePath = `${target.directory.path}/${name}`;
      const created: ExplorerNode = { id: sourcePath, name, path: sourcePath, kind: "file", handle };
      setRoot((current) =>
        current
          ? updateNode(current, target.directory.id, (node) => ({
              ...node,
              expanded: true,
              children: sortNodes([...(node.children ?? []), created]),
            }))
          : current,
      );
    } catch (cause) {
      if ((cause as DOMException).name !== "AbortError")
        setDirectoryError(cause instanceof Error ? cause.message : t("3D Textファイルを作成できませんでした"));
    }
  };

  const createRecordingDestination = async (settings: RecordingSettings): Promise<RecordingDestination> => {
    const target = await writableRecordingDirectory();
    const { handle, name } = await createUniqueFile(
      target.handle,
      target.directory.children ?? [],
      recordingFileName(settings),
    );
    let writable: FileSystemWritableFileStream | null = null;
    try {
      writable = await handle.createWritable();
      return {
        name,
        target: new StreamTarget(writable, { chunked: true, chunkSize: 4 * 1024 * 1024 }),
        complete: () => registerRecordedFile(target.directory, handle, name, recordingMimeType(settings)),
        discard: async () => {
          // Also release a writable opened before Output.start(), which a
          // never-started StreamTarget has not acquired a writer for yet.
          await writable?.abort().catch(() => undefined);
          await target.handle.removeEntry(name);
        },
      };
    } catch (error) {
      await writable?.abort().catch(() => undefined);
      await target.handle.removeEntry(name).catch(() => undefined);
      throw error;
    }
  };

  return (
    <section
      className="media-panel panel"
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const assetId = (event.target as HTMLElement).closest<HTMLElement>("[data-asset-id]")?.dataset.assetId;
        if (assetId) controller.selectAsset(assetId);
        controller.openContextMenu({
          x: event.clientX,
          y: event.clientY,
          scope: "media",
          time: controller.getSnapshot().currentTime,
          timelineY: 32,
          positionX: 0,
          positionY: 0,
        });
      }}
    >
      <TabList
        className="panel-tabs"
        size="small"
        selectedValue={state.leftPanelTab}
        aria-label={t("メディア")}
        onTabSelect={(_, data) => controller.setLeftPanelTab(data.value as typeof state.leftPanelTab)}
      >
        <Tab value="media">{t("メディア")}</Tab>
        <Tab value="recording">
          {t("収録")}
          {recordingBusy && <span className="recording-tab-dot" aria-label={t("収録中")} />}
        </Tab>
        <Tab value="plugins">{t("モジュール")}</Tab>
        <Tab value="export">{t("書き出し")}</Tab>
        <Tab value="settings">{t("設定")}</Tab>
      </TabList>
      <Suspense
        fallback={
          state.leftPanelTab === "recording" ? <div className="recording-loading">{t("読み込み中…")}</div> : null
        }
      >
        <RecordingPanel
          active={state.leftPanelTab === "recording"}
          directoryName={currentDirectory?.handle?.kind === "directory" ? currentDirectory.path : null}
          directoryError={directoryError}
          onChooseDirectory={openLocalDirectory}
          createDestination={createRecordingDestination}
          onRecordingChange={setRecordingBusy}
        />
      </Suspense>
      {state.leftPanelTab === "recording" ? null : state.leftPanelTab === "plugins" ? (
        <Suspense fallback={null}>
          <PluginPanel />
        </Suspense>
      ) : state.leftPanelTab === "export" ? (
        <Suspense fallback={null}>
          <ExportPanel />
        </Suspense>
      ) : state.leftPanelTab === "settings" ? (
        <Suspense fallback={null}>
          <SettingsPanel />
        </Suspense>
      ) : (
        <div className="media-explorer">
          <div className="media-toolbar">
            <Menu open={directoryMenuOpen} onOpenChange={(_, data) => setDirectoryMenuOpen(data.open)}>
              <MenuTrigger disableButtonEnhancement>
                <Button size="icon" aria-label={t("ディレクトリの参照元を選択")} title={t("メディアフォルダを開く")}>
                  <FolderOpen />
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList aria-label={t("ディレクトリの参照元")}>
                  <MenuItem
                    icon={<HardDrive />}
                    onClick={() => {
                      setDirectoryMenuOpen(false);
                      void openLocalDirectory();
                    }}
                  >
                    {t("ローカルを参照")}
                  </MenuItem>
                  <MenuItem
                    icon={<Cloud />}
                    onClick={() => {
                      setDirectoryMenuOpen(false);
                      setS3DialogOpen(true);
                    }}
                  >
                    {t("S3互換ストレージを参照")}
                  </MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
            <Menu open={createMenuOpen} onOpenChange={(_, data) => setCreateMenuOpen(data.open)}>
              <MenuTrigger disableButtonEnhancement>
                <Button size="icon" variant="ghost" aria-label={t("ファイルを作成")} title={t("ファイルを作成")}>
                  <FileAdd />
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList aria-label={t("作成するファイル")}>
                  <MenuItem
                    icon={<TextFont />}
                    secondaryContent=".gfxtext.json"
                    onClick={() => void createTextDocument()}
                  >
                    {t("テキストを作成")}
                  </MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
            <span className="spacer" />
            <Tooltip label={t(view === "tree" ? "グリッド表示へ切り替え" : "階層表示へ切り替え")}>
              <Button
                size="icon"
                variant="ghost"
                className="media-view-toggle active-soft"
                onClick={() => changeView(view === "tree" ? "grid" : "tree")}
                aria-label={t(view === "tree" ? "グリッド表示" : "階層表示")}
                role="switch"
                aria-checked={view === "grid"}
              >
                <ListTree />
                <i />
                <Grid2X2 />
              </Button>
            </Tooltip>
            {root && (
              <>
                <Tooltip label={t("フォルダを更新")}>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => void refreshDirectory()}
                    aria-label={t("フォルダを更新")}
                  >
                    <RotateCcw />
                  </Button>
                </Tooltip>
                <Tooltip label={t("フォルダーを閉じる")}>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => void closeDirectory()}
                    aria-label={t("フォルダーを閉じる")}
                  >
                    <X />
                  </Button>
                </Tooltip>
              </>
            )}
          </div>
          <Input
            className="search-box"
            contentBefore={<Search />}
            aria-label={t("フォルダ内を検索")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("フォルダ内を検索")}
          />
          {view === "tree" ? (
            <div className="explorer-location">
              {root?.path.startsWith("s3://") ? <Cloud /> : <HardDrive />}
              <span>{root?.name ?? t("メディアフォルダ未選択")}</span>
              <small>{state.assets.length}</small>
            </div>
          ) : (
            <div className="explorer-location explorer-breadcrumbs">
              <Button
                variant="ghost"
                aria-label={t("上のフォルダへ")}
                disabled={directoryTrail.length <= 1}
                onClick={() => setCurrentDirectoryId(directoryTrail.at(-2)?.id ?? root?.id ?? null)}
              >
                <ArrowLeft />
              </Button>
              {root?.path.startsWith("s3://") ? <Cloud /> : <HardDrive />}
              {directoryTrail.map((node, index) => (
                <Button
                  variant="ghost"
                  key={node.id}
                  className={index === directoryTrail.length - 1 ? "current" : ""}
                  onClick={() => setCurrentDirectoryId(node.id)}
                >
                  {node.name}
                </Button>
              ))}
              <small>{gridChildren.length}</small>
            </div>
          )}
          {view === "tree" ? (
            <div className="media-tree" role="tree" aria-label={t("メディアエクスプローラー")}>
              {visibleRoot ? (
                <ExplorerRow
                  node={visibleRoot}
                  depth={0}
                  forceExpanded={Boolean(query)}
                  assetsByPath={assetsByPath}
                  selectedAssetId={state.selectedAssetId}
                  onToggle={toggleDirectory}
                  onImport={importNode}
                  onOpenGfxText={openGfxTextNode}
                  onStage={controller.stageExplorerFile}
                  onSelect={controller.selectAsset}
                />
              ) : (
                <div className="empty-media">
                  <FolderOpen />
                  <strong>{t("メディアフォルダを開く")}</strong>
                  <span>{t("フォルダ階層を展開して素材を選択できます")}</span>
                </div>
              )}
              {standaloneAssets.length > 0 && (
                <div className="standalone-assets">
                  <div className="media-tree-section">
                    <File /> {t("単体ファイル")}
                  </div>
                  {standaloneAssets.map((asset) => (
                    <AssetRow
                      key={asset.id}
                      asset={asset}
                      depth={1}
                      selected={state.selectedAssetId === asset.id}
                      onSelect={controller.selectAsset}
                      onRestore={controller.restoreMediaAccess}
                    />
                  ))}
                </div>
              )}
              {directoryError && <div className="explorer-error">{directoryError}</div>}
            </div>
          ) : (
            <div className="media-grid-page" role="list" aria-label={t("メディアグリッド")}>
              {currentDirectory ? (
                visibleGridChildren.map((node) => (
                  <ExplorerGridCard
                    key={node.id}
                    node={node}
                    asset={assetsByPath.get(node.path)}
                    selectedAssetId={state.selectedAssetId}
                    playing={state.playing}
                    onOpenDirectory={openGridDirectory}
                    onImport={importNode}
                    onOpenGfxText={openGfxTextNode}
                    onStage={controller.stageExplorerFile}
                    onSelect={controller.selectAsset}
                  />
                ))
              ) : (
                <div className="empty-media">
                  <FolderOpen />
                  <strong>{t("メディアフォルダを開く")}</strong>
                  <span>{t("フォルダごとにページを移動して素材を表示できます")}</span>
                </div>
              )}
              {currentDirectory && visibleGridChildren.length < gridChildren.length && (
                <GridLoadMore onVisible={() => setGridLimit((limit) => Math.min(gridChildren.length, limit + 120))} />
              )}
              {currentDirectory && gridChildren.length === 0 && (
                <div className="empty-grid-page">{t("このフォルダに表示できる項目はありません")}</div>
              )}
              {!root &&
                standaloneAssets.map((asset) => (
                  <GridAssetCard
                    key={asset.id}
                    asset={asset}
                    selected={state.selectedAssetId === asset.id}
                    playing={state.playing}
                    onSelect={controller.selectAsset}
                    onRestore={controller.restoreMediaAccess}
                  />
                ))}
              {directoryError && <div className="explorer-error">{directoryError}</div>}
            </div>
          )}
        </div>
      )}
      {s3DialogOpen && <S3ConnectionDialog onCancel={() => setS3DialogOpen(false)} onConnect={openS3Directory} />}
    </section>
  );
}
