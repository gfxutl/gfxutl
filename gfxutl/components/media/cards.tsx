import {
  ArrowSync16Regular as RefreshCw,
  ChevronDown16Regular as ChevronDown,
  ChevronRight16Regular as ChevronRight,
  Folder16Regular as Folder,
  FolderOpen16Regular as FolderOpen,
} from "@fluentui/react-icons";

import { Button } from "../ui/button";

import { useEffect, useRef } from "react";

import type { MediaAsset } from "../../core/interface";

import { useI18n } from "../../core/i18n";

import {
  ExplorerNode,
  setAssetDragData,
  setExplorerDragData,
  isSupported,
  isGfxText,
  isBrowserPreviewImage,
  isBrowserPreviewVideo,
  extensionLabel,
} from "./explorer-model";
import { MediaThumbnail, ExplorerImageThumbnail, ExplorerVideoThumbnail } from "./thumbnails";
import { KindIcon, FileKindIcon } from "./icons";
export function ExplorerGridCard({
  node,
  asset,
  selectedAssetId,
  playing,
  onOpenDirectory,
  onImport,
  onOpenGfxText,
  onStage,
  onSelect,
}: {
  node: ExplorerNode;
  asset?: MediaAsset;
  selectedAssetId: string | null;
  playing: boolean;
  onOpenDirectory: (node: ExplorerNode) => Promise<void>;
  onImport: (node: ExplorerNode) => Promise<string | null>;
  onOpenGfxText: (node: ExplorerNode) => Promise<void>;
  onStage: (path: string, file?: File, handle?: FileSystemFileHandle, loadFile?: () => Promise<File>) => void;
  onSelect: (id: string | null) => void;
}) {
  const { t } = useI18n();
  if (node.kind === "directory") {
    return (
      <div className="explorer-grid-item" role="listitem" data-explorer-path={node.path}>
        <Button
          variant="ghost"
          className={`explorer-grid-card directory-card ${node.accessRequired ? "access-required" : ""}`}
          aria-label={`${t("フォルダーを開く")}: ${node.name}`}
          onClick={() => void onOpenDirectory(node)}
        >
          <span className="grid-card-visual">{node.loading ? <RefreshCw className="spin" /> : <FolderOpen />}</span>
          <span className="grid-card-name">{node.name}</span>
          <small>{t(node.accessRequired ? "アクセス許可" : "フォルダ")}</small>
        </Button>
      </div>
    );
  }
  const supported = isSupported(node.name);
  const gfxText = isGfxText(node.name);
  const unavailable = asset?.fileStatus === "permission-required" || asset?.fileStatus === "missing";
  const status = gfxText
    ? "3D TEXT"
    : asset?.fileStatus === "loading"
      ? t("読込中")
      : unavailable
        ? t("再接続")
        : asset?.width
          ? `${asset.width} × ${asset.height}`
          : extensionLabel(node.name);
  return (
    <div className="explorer-grid-item" role="listitem" data-explorer-path={node.path}>
      <Button
        variant="ghost"
        data-asset-id={asset?.id}
        className={`explorer-grid-card media-card ${asset?.id === selectedAssetId ? "selected" : ""} ${supported || gfxText ? "" : "unsupported"}`}
        draggable={supported}
        disabled={!supported && !gfxText}
        aria-label={node.name}
        title={gfxText ? t("ダブルクリックで3D Textを編集") : supported ? node.path : t("未対応のファイル形式")}
        onClick={() => {
          if (!gfxText && asset?.fileStatus === "ready") onSelect(asset.id);
          else if (!gfxText) void onImport(node);
        }}
        onDoubleClick={() => {
          if (gfxText) void onOpenGfxText(node);
        }}
        onKeyDown={(event) => {
          if (gfxText && event.key === "Enter") void onOpenGfxText(node);
        }}
        onDragStart={(event) => {
          if (asset?.fileStatus === "ready") {
            setAssetDragData(event.dataTransfer, asset.id);
            return;
          }
          const handle = node.handle?.kind === "file" ? node.handle : undefined;
          onStage(node.path, node.file, handle, node.loadFile);
          setExplorerDragData(event.dataTransfer, node.path);
        }}
      >
        <span className="grid-card-visual">
          {asset ? (
            <MediaThumbnail asset={asset} playing={playing} />
          ) : isBrowserPreviewImage(node.name) && !node.loadFile ? (
            <ExplorerImageThumbnail node={node} />
          ) : isBrowserPreviewVideo(node.name) && !node.loadFile ? (
            <ExplorerVideoThumbnail node={node} playing={playing} />
          ) : (
            <FileKindIcon name={node.name} />
          )}
        </span>
        <span className="grid-card-name">{node.name}</span>
        <small className={asset?.fileStatus && asset.fileStatus !== "ready" ? "media-file-status" : ""}>{status}</small>
      </Button>
    </div>
  );
}

export function GridAssetCard({
  asset,
  selected,
  playing,
  onSelect,
  onRestore,
}: {
  asset: MediaAsset;
  selected: boolean;
  playing: boolean;
  onSelect: (id: string | null) => void;
  onRestore: (id?: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const unavailable = asset.fileStatus === "permission-required" || asset.fileStatus === "missing";
  const status =
    asset.fileStatus === "loading"
      ? t("読込中")
      : unavailable
        ? t("再接続")
        : asset.width
          ? `${asset.width} × ${asset.height}`
          : extensionLabel(asset.name);
  return (
    <div className="explorer-grid-item" role="listitem">
      <Button
        variant="ghost"
        data-asset-id={asset.id}
        className={`explorer-grid-card media-card ${selected ? "selected" : ""} ${unavailable ? "media-unavailable" : ""}`}
        draggable={asset.fileStatus === "ready" || !asset.handle}
        aria-label={asset.name}
        onClick={() => {
          onSelect(asset.id);
          if (unavailable) void onRestore(asset.id);
        }}
        onDragStart={(event) => setAssetDragData(event.dataTransfer, asset.id)}
      >
        <span className="grid-card-visual">
          <MediaThumbnail asset={asset} playing={playing} />
        </span>
        <span className="grid-card-name">{asset.name}</span>
        <small className={asset.fileStatus && asset.fileStatus !== "ready" ? "media-file-status" : ""}>{status}</small>
      </Button>
    </div>
  );
}

export function ExplorerRow({
  node,
  depth,
  forceExpanded,
  assetsByPath,
  selectedAssetId,
  onToggle,
  onImport,
  onOpenGfxText,
  onStage,
  onSelect,
}: {
  node: ExplorerNode;
  depth: number;
  forceExpanded: boolean;
  assetsByPath: Map<string, MediaAsset>;
  selectedAssetId: string | null;
  onToggle: (node: ExplorerNode) => void;
  onImport: (node: ExplorerNode) => Promise<string | null>;
  onOpenGfxText: (node: ExplorerNode) => Promise<void>;
  onStage: (path: string, file?: File, handle?: FileSystemFileHandle, loadFile?: () => Promise<File>) => void;
  onSelect: (id: string | null) => void;
}) {
  const { t } = useI18n();
  if (node.kind === "directory") {
    const expanded = forceExpanded || node.expanded;
    return (
      <div className="media-tree-branch">
        <Button
          variant="ghost"
          data-explorer-path={node.path}
          role="treeitem"
          aria-expanded={expanded}
          className={`media-tree-row folder-row ${node.accessRequired ? "access-required" : ""}`}
          style={{ paddingLeft: 7 + depth * 15 }}
          aria-label={`${node.name} ${t("フォルダ")}`}
          onClick={() => void onToggle(node)}
        >
          {node.loading ? <RefreshCw className="spin" /> : expanded ? <ChevronDown /> : <ChevronRight />}
          {expanded ? <FolderOpen className="folder-icon" /> : <Folder className="folder-icon" />}
          <span>{node.name}</span>
          {node.accessRequired && <small>{t("アクセス許可")}</small>}
        </Button>
        {expanded && (
          <div role="group">
            {node.children?.map((child) => (
              <ExplorerRow
                key={child.id}
                node={child}
                depth={depth + 1}
                forceExpanded={forceExpanded}
                assetsByPath={assetsByPath}
                selectedAssetId={selectedAssetId}
                onToggle={onToggle}
                onImport={onImport}
                onOpenGfxText={onOpenGfxText}
                onStage={onStage}
                onSelect={onSelect}
              />
            ))}
            {node.children?.length === 0 && (
              <div className="empty-directory" style={{ paddingLeft: 31 + depth * 15 }}>
                {t("空のフォルダ")}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
  const asset = assetsByPath.get(node.path);
  const supported = isSupported(node.name);
  const gfxText = isGfxText(node.name);
  return (
    <Button
      variant="ghost"
      data-explorer-path={node.path}
      data-asset-id={asset?.id}
      role="treeitem"
      className={`media-tree-row file-row media-card ${asset?.id === selectedAssetId ? "selected" : ""} ${supported || gfxText ? "" : "unsupported"}`}
      style={{ paddingLeft: 25 + depth * 15 }}
      draggable={supported}
      aria-label={node.name}
      title={gfxText ? t("ダブルクリックで3D Textを編集") : supported ? node.path : t("未対応のファイル形式")}
      onClick={() => {
        if (!gfxText && asset?.fileStatus === "ready") onSelect(asset.id);
        else if (!gfxText) void onImport(node);
      }}
      onDoubleClick={() => {
        if (gfxText) void onOpenGfxText(node);
      }}
      onKeyDown={(event) => {
        if (gfxText && event.key === "Enter") void onOpenGfxText(node);
      }}
      onDragStart={(event) => {
        if (asset?.fileStatus === "ready") {
          setAssetDragData(event.dataTransfer, asset.id);
          return;
        }
        const handle = node.handle?.kind === "file" ? node.handle : undefined;
        onStage(node.path, node.file, handle, node.loadFile);
        setExplorerDragData(event.dataTransfer, node.path);
      }}
    >
      <FileKindIcon name={node.name} asset={asset} />
      <span>{node.name}</span>
      <small className={asset?.fileStatus && asset.fileStatus !== "ready" ? "media-file-status" : ""}>
        {gfxText
          ? "3D TEXT"
          : asset?.fileStatus === "loading"
            ? t("読込中")
            : asset?.fileStatus === "permission-required" || asset?.fileStatus === "missing"
              ? t("再接続")
              : asset?.width
                ? `${asset.width} × ${asset.height}`
                : extensionLabel(node.name)}
      </small>
    </Button>
  );
}

export function AssetRow({
  asset,
  depth,
  selected,
  onSelect,
  onRestore,
}: {
  asset: MediaAsset;
  depth: number;
  selected: boolean;
  onSelect: (id: string | null) => void;
  onRestore: (id?: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const unavailable = asset.fileStatus === "permission-required" || asset.fileStatus === "missing";
  return (
    <Button
      variant="ghost"
      data-asset-id={asset.id}
      className={`media-tree-row file-row media-card ${selected ? "selected" : ""}`}
      style={{ paddingLeft: 25 + depth * 15 }}
      draggable={asset.fileStatus === "ready" || !asset.handle}
      onClick={() => {
        onSelect(asset.id);
        if (unavailable) void onRestore(asset.id);
      }}
      onDragStart={(event) => setAssetDragData(event.dataTransfer, asset.id)}
    >
      <KindIcon kind={asset.kind} />
      <span>{asset.name}</span>
      <small className={asset.fileStatus && asset.fileStatus !== "ready" ? "media-file-status" : ""}>
        {asset.fileStatus === "loading"
          ? t("読込中")
          : unavailable
            ? t("再接続")
            : asset.width
              ? `${asset.width} × ${asset.height}`
              : extensionLabel(asset.name)}
      </small>
    </Button>
  );
}

export function GridLoadMore({ onVisible }: { onVisible: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) onVisible();
      },
      { rootMargin: "240px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [onVisible]);
  return <div ref={ref} className="media-grid-load-more" aria-hidden="true" />;
}
