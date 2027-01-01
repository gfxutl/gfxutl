import {
  ArrowSync16Regular as RefreshCw,
  DocumentImage16Regular as FileImage,
  VideoClip16Regular as FileVideo,
} from "@fluentui/react-icons";

import { useEffect, useRef, useState } from "react";

import { useEditor } from "../../core/interface";
import type { MediaAsset } from "../../core/interface";

import { useI18n } from "../../core/i18n";

import { ExplorerNode, readExplorerFile, formatDuration } from "./explorer-model";
import { KindIcon } from "./icons";
export function MediaThumbnail({ asset, playing }: { asset: MediaAsset; playing: boolean }) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hovered, setHovered] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "80px" });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || asset.kind === "model" || (asset.fileStatus && asset.fileStatus !== "ready")) return;
    let cancelled = false;
    let timer = 0;
    const abortController = new AbortController();
    const startedAt = performance.now();
    const draw = async () => {
      if (playing) return;
      const isPreviewing = hovered && asset.kind === "video" && asset.duration > 0;
      const elapsed = (performance.now() - startedAt) / 1000;
      const time = isPreviewing
        ? elapsed % asset.duration
        : asset.kind === "video"
          ? Math.min(asset.duration * 0.1, Math.max(0, asset.duration - 0.04))
          : 0;
      try {
        const thumbnail = await controller.getMediaThumbnail(asset.id, time, undefined, abortController.signal);
        const raster = thumbnail.frame ?? thumbnail.bitmap;
        if (cancelled) {
          raster?.close();
          return;
        }
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");
        if (canvas && context) {
          context.clearRect(0, 0, canvas.width, canvas.height);
          if (raster) {
            const sourceWidth = raster instanceof VideoFrame ? raster.displayWidth : raster.width;
            const sourceHeight = raster instanceof VideoFrame ? raster.displayHeight : raster.height;
            const scale = Math.max(canvas.width / sourceWidth, canvas.height / sourceHeight);
            const targetWidth = sourceWidth * scale;
            const targetHeight = sourceHeight * scale;
            try {
              context.drawImage(
                raster,
                (canvas.width - targetWidth) / 2,
                (canvas.height - targetHeight) / 2,
                targetWidth,
                targetHeight,
              );
            } finally {
              raster.close();
            }
          } else if (thumbnail.peaks?.length) {
            context.fillStyle = "#182923";
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.fillStyle = "#80b8a2";
            const barWidth = canvas.width / thumbnail.peaks.length;
            thumbnail.peaks.forEach((peak, index) => {
              const barHeight = Math.max(1, peak * canvas.height * 0.88);
              context.fillRect(
                index * barWidth + 1,
                (canvas.height - barHeight) / 2,
                Math.max(1, barWidth - 2),
                barHeight,
              );
            });
          }
        } else raster?.close();
      } catch {
        /* A disconnected handle is represented by the status badge. */
      }
      if (!cancelled && isPreviewing) timer = window.setTimeout(draw, 100);
    };
    void draw();
    return () => {
      cancelled = true;
      abortController.abort();
      window.clearTimeout(timer);
    };
  }, [asset.duration, asset.fileStatus, asset.id, asset.kind, controller, hovered, playing, visible]);

  return (
    <div
      ref={hostRef}
      className={`media-thumb thumb-${asset.kind}`}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <canvas ref={canvasRef} width={160} height={90} aria-label={`${asset.name} ${t("プレビュー")}`} />
      <KindIcon kind={asset.kind} />
      {asset.duration > 0 && <time>{formatDuration(asset.duration)}</time>}
      {asset.fileStatus && asset.fileStatus !== "ready" && (
        <span className="media-file-status">
          <RefreshCw />
          {t(asset.fileStatus === "loading" ? "読込中" : "再接続")}
        </span>
      )}
    </div>
  );
}

export function ExplorerImageThumbnail({ node }: { node: ExplorerNode }) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "80px" });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    void (async () => {
      try {
        const file = await readExplorerFile(node);
        if (!file || cancelled) return;
        objectUrl = URL.createObjectURL(file);
        if (!cancelled) setUrl(objectUrl);
      } catch {
        /* The file card remains available even if thumbnail access fails. */
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [node.file, node.handle, node.loadFile, node.path, visible]);

  return (
    <span ref={hostRef} className="explorer-image-thumbnail-host">
      {url ? (
        <img
          className="explorer-image-thumbnail"
          src={url}
          alt={`${node.name} ${t("プレビュー")}`}
          loading="lazy"
          decoding="async"
          draggable={false}
        />
      ) : (
        <FileImage />
      )}
    </span>
  );
}

export function ExplorerVideoThumbnail({ node, playing }: { node: ExplorerNode; playing: boolean }) {
  const { controller } = useEditor(() => null);
  const hostRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [previewAsset, setPreviewAsset] = useState<MediaAsset | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "80px" });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) {
      setPreviewAsset(null);
      return;
    }
    let cancelled = false;
    let previewId = `explorer-preview:${node.path}`;
    void (async () => {
      try {
        const handle = node.handle?.kind === "file" ? node.handle : undefined;
        const file = await readExplorerFile(node);
        if (!file || cancelled) return;
        previewId = `explorer-preview:${node.path}:${file.size}:${file.lastModified}`;
        const info = await controller.prepareMediaPreview(file, previewId, handle);
        if (cancelled) {
          controller.releaseMediaPreview(previewId);
          return;
        }
        setPreviewAsset({
          id: previewId,
          name: node.name,
          kind: "video",
          duration: info.duration,
          size: file.size,
          width: info.width,
          height: info.height,
          codec: info.codec,
          hasAudio: info.hasAudio,
          lastModified: file.lastModified,
          color: "#49636f",
          fileStatus: "ready",
        });
      } catch {
        /* Unsupported codecs keep the lightweight file icon. */
      }
    })();
    return () => {
      cancelled = true;
      controller.releaseMediaPreview(previewId);
    };
  }, [controller, node.file, node.handle, node.loadFile, node.name, node.path, visible]);

  return (
    <span ref={hostRef} className="explorer-video-thumbnail">
      {previewAsset ? <MediaThumbnail asset={previewAsset} playing={playing} /> : <FileVideo />}
    </span>
  );
}
