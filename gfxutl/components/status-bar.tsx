import { Tab, TabList } from "@fluentui/react-components";
import {
  Database16Regular as Database,
  Delete16Regular as Trash2,
  Gauge16Regular as Gauge,
  Timeline20Regular as Timeline,
} from "@fluentui/react-icons";
import { Button } from "./ui/button";
import { Tooltip } from "./ui/tooltip";

import { shallowEqual, useEditor } from "../core/interface";

import { useI18n } from "../core/i18n";

export function StatusBar() {
  const { state, controller } = useEditor(
    (value) => ({
      cache: value.cache,
      engine: value.engine,
      mediaBuffer: value.mediaBuffer,
      rendererStats: value.rendererStats,
      settings: value.settings,
    }),
    shallowEqual,
  );
  const { locale, t } = useI18n();
  const used = state.cache.usedBytes / 1024 / 1024;
  const max = state.cache.maxBytes / 1024 / 1024;
  const mediaUsed = state.mediaBuffer.usedBytes / 1024 / 1024;
  const mediaMax = state.mediaBuffer.maxBytes / 1024 / 1024;
  const ramPreviewEnabled = state.settings.ramPreviewEnabled;
  const gpuContext =
    state.engine === "webgpu"
      ? "WebGPU"
      : state.engine === "webgl2"
        ? "WebGL"
        : state.engine === "unsupported"
          ? t("GPU利用不可")
          : t("GPU初期化中");
  return (
    <footer className="status-bar panel">
      <TabList className="bottom-pane-tabs" size="small" selectedValue="timeline" aria-label={t("下部ペイン")}>
        <Tab value="timeline" className="bottom-pane-tab bottom-pane-tab-timeline" icon={<Timeline />}>
          {t("タイムライン")}
        </Tab>
      </TabList>
      <div className="status-center">
        <span className="gpu-context" data-gpu-context={state.engine}>
          <i className={`engine-light ${state.engine}`} />
          <Gauge />
          {gpuContext}
        </span>
        <span
          className="renderer-stats"
          title={`Lines ${state.rendererStats.lines} / Points ${state.rendererStats.points} / Geometries ${state.rendererStats.geometries} / Textures ${state.rendererStats.textures}${state.rendererStats.preview ? ` / CPU p95 ${state.rendererStats.preview.p95Ms.toFixed(1)} ms / Queue ${state.rendererStats.preview.queueMs.toFixed(1)} / Scene ${state.rendererStats.preview.sceneMs.toFixed(1)} / Decode ${state.rendererStats.preview.decodeMs.toFixed(1)} / Plugin ${state.rendererStats.preview.pluginMs.toFixed(1)} / Submit ${state.rendererStats.preview.submitMs.toFixed(1)} / Skipped ${state.rendererStats.preview.skippedFrames} / Cache ${(state.rendererStats.preview.cacheHitRate * 100).toFixed(0)}% / Scale ${state.rendererStats.preview.scale}${state.rendererStats.preview.gpuMs === undefined ? "" : ` / GPU ${state.rendererStats.preview.gpuMs.toFixed(1)} ms`}` : ""}`}
        >
          {state.rendererStats.calls} calls · {state.rendererStats.triangles.toLocaleString(locale)} tris ·{" "}
          {(state.rendererStats.preview?.p95Ms ?? state.rendererStats.frameMs).toFixed(1)} ms{" "}
          {state.rendererStats.preview ? "p95" : "CPU"}
        </span>
      </div>
      <div
        title={`推定CPU ${((state.mediaBuffer.cpuBytes ?? 0) / 1024 / 1024).toFixed(1)} MiB / GPU ${((state.mediaBuffer.gpuBytes ?? 0) / 1024 / 1024).toFixed(1)} MiB / Worker推定 ${((state.mediaBuffer.totalEstimatedBytes ?? 0) / 1024 / 1024).toFixed(1)} / ${((state.mediaBuffer.totalBudgetBytes ?? 0) / 1024 / 1024).toFixed(0)} MiB（ブラウザー・ドライバーの実測値ではありません）`}
        className="media-buffer-meter"
        data-media-buffer-entries={state.mediaBuffer.entries}
        data-media-buffer-pending={state.mediaBuffer.pending}
      >
        <Database />
        <span>{t("メディアバッファ")}</span>
        <div className="meter">
          <i style={{ width: `${mediaMax > 0 ? Math.min(100, (mediaUsed / mediaMax) * 100) : 0}%` }} />
        </div>
        <strong>
          {mediaUsed.toFixed(1)} / {mediaMax.toFixed(0)} MB
        </strong>
        <span className="codec">
          {state.mediaBuffer.entries} files · {state.mediaBuffer.instances} instances
          {state.mediaBuffer.pending ? ` · ${state.mediaBuffer.pending} loading` : ""}
        </span>
      </div>
      <div
        className={`cache-meter ${ramPreviewEnabled ? "" : "disabled"}`}
        data-cache-entries={state.cache.entries}
        data-cache-enabled={ramPreviewEnabled}
      >
        <Database />
        <span>{t("RAMプレビュー")}</span>
        <div className="meter">
          <i style={{ width: `${ramPreviewEnabled && max > 0 ? Math.min(100, (used / max) * 100) : 0}%` }} />
        </div>
        <strong>{ramPreviewEnabled ? `${used.toFixed(1)} / ${max.toFixed(0)} MB` : t("無効")}</strong>
        <span className="codec">H.264</span>
        <Tooltip label={t("キャッシュを消去")}>
          <Button
            variant="ghost"
            size="icon"
            disabled={!ramPreviewEnabled || !state.cache.entries}
            onClick={controller.clearCache}
          >
            <Trash2 />
          </Button>
        </Tooltip>
      </div>
    </footer>
  );
}
