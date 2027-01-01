import { BackgroundProperties } from "./inspector/background-properties";
import { SelectedClipProperties } from "./inspector/selected-clip-properties";
import { MetadataView } from "./inspector/metadata";

import { RealtimeLayerInspector } from "./inspector/realtime-layer-inspector";

import { CameraKeyframeInspector } from "./inspector/keyframes";

import { NumberField } from "./inspector/fields";

import { Tab, TabList } from "@fluentui/react-components";
import { Input } from "./ui/fields";

import { Button } from "./ui/button";

import { useEffect, useState } from "react";
import { shallowEqual, useEditor } from "../core/interface";

import { useI18n } from "../core/i18n";

export function InspectorPanel() {
  const { state, controller } = useEditor(
    (value) => ({
      assets: value.assets,
      background: value.background,
      backgroundSelected: value.backgroundSelected,
      clips: value.clips,
      currentTime: value.playing ? Math.floor(value.currentTime * 2) / 2 : value.currentTime,
      duration: value.duration,
      fonts: value.fonts,
      fps: value.fps,
      selectedAssetId: value.selectedAssetId,
      selectedCameraKeyframeIds: value.selectedCameraKeyframeIds,
      selectedClipId: value.selectedClipId,
    }),
    shallowEqual,
  );
  const { t } = useI18n();
  const [tab, setTab] = useState<"properties" | "inspector" | "metadata">("properties");
  const selected = state.clips.find((clip) => clip.id === state.selectedClipId);
  const selectedCameraKeyframeIds = new Set(state.selectedCameraKeyframeIds);
  const selectedCameraKeyframes = (state.background.scene.keyframes ?? []).filter((keyframe) =>
    selectedCameraKeyframeIds.has(keyframe.id),
  );
  const cameraKeyframeSelection = state.selectedCameraKeyframeIds.join(":");
  const background = state.backgroundSelected && selectedCameraKeyframes.length === 0 ? state.background : null;
  const asset =
    state.assets.find((item) => item.id === selected?.assetId) ??
    state.assets.find((item) => item.id === state.selectedAssetId);
  useEffect(() => {
    if (cameraKeyframeSelection) setTab("properties");
  }, [cameraKeyframeSelection]);
  return (
    <section
      className="inspector-panel panel"
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        controller.openContextMenu({
          x: event.clientX,
          y: event.clientY,
          scope: "inspector",
          time: controller.getSnapshot().currentTime,
          timelineY: selected?.y ?? 32,
          positionX: selected?.positionX ?? 0,
          positionY: selected?.positionY ?? 0,
        });
      }}
    >
      <TabList
        className="inspector-tabs"
        size="small"
        selectedValue={tab}
        aria-label={t("プロパティ")}
        onTabSelect={(_, data) => setTab(data.value as typeof tab)}
      >
        <Tab value="properties">{t("プロパティ")}</Tab>
        <Tab value="inspector">{t("インスペクター")}</Tab>
        <Tab value="metadata">{t("メタデータ")}</Tab>
      </TabList>
      {tab !== "inspector" && (
        <div className="selected-clip">
          <div>
            <strong>
              {selectedCameraKeyframes.length
                ? t("{name} キーフレーム", { name: state.background.scene.camera.name })
                : (selected?.name ?? background?.name ?? asset?.name ?? t("項目未選択"))}
            </strong>
          </div>
          {selected && (
            <div className="clip-state-controls" role="group" aria-label={t("クリップ状態")}>
              <Button
                variant="ghost"
                className={selected.muted ? "active" : ""}
                aria-pressed={selected.muted === true}
                title={t("ミュート")}
                onClick={() => controller.updateClip(selected.id, { muted: !selected.muted })}
              >
                M
              </Button>
              <Button
                variant="ghost"
                className={selected.solo ? "active" : ""}
                aria-pressed={selected.solo === true}
                title={t("ソロ")}
                onClick={() => controller.updateClip(selected.id, { solo: !selected.solo })}
              >
                S
              </Button>
              <Button
                variant="ghost"
                className={selected.locked ? "active" : ""}
                aria-pressed={selected.locked === true}
                title={t("ロック")}
                onClick={() => controller.updateClip(selected.id, { locked: !selected.locked })}
              >
                L
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="inspector-scroll">
        {tab === "inspector" ? (
          <RealtimeLayerInspector
            clips={state.clips}
            currentTime={state.currentTime}
            fps={state.fps}
            selectedClipId={state.selectedClipId}
            onSelect={controller.selectClip}
            onToggleVisibility={(id, visible) => controller.updateClip(id, { visible })}
          />
        ) : tab === "metadata" ? (
          selectedCameraKeyframes.length ? (
            <div className="metadata-view">
              <div className="metadata-row">
                <span>{t("種類")}</span>
                <strong>CAMERA KEYFRAME</strong>
              </div>
              <div className="metadata-row">
                <span>{t("時刻")}</span>
                <strong>{selectedCameraKeyframes[0].time.toFixed(3)}s</strong>
              </div>
              <div className="metadata-row">
                <span>{t("プロパティ")}</span>
                <strong>{selectedCameraKeyframes.length}</strong>
              </div>
            </div>
          ) : background ? (
            <div className="metadata-view">
              <div className="metadata-row">
                <span>{t("名前")}</span>
                <strong>{t("背景オブジェクト")}</strong>
              </div>
              <div className="metadata-row">
                <span>{t("種類")}</span>
                <strong>SCENE BACKGROUND</strong>
              </div>
              <div className="metadata-row">
                <span>{t("表示範囲")}</span>
                <strong>{t("プロジェクト全体")}</strong>
              </div>
            </div>
          ) : (
            <MetadataView clip={selected} asset={asset} fps={state.fps} />
          )
        ) : selectedCameraKeyframes.length ? (
          <CameraKeyframeInspector
            keyframes={selectedCameraKeyframes}
            duration={state.duration}
            cameraName={state.background.scene.camera.name}
          />
        ) : background ? (
          <BackgroundProperties background={background} state={state} controller={controller} />
        ) : !selected ? (
          <div className="metadata-empty">{t("編集するタイムラインクリップを選択してください")}</div>
        ) : selected.kind === "group" ? (
          <div className="inspector-section group-inspector">
            <div className="section-title">
              <span>{t("タイムライングループ")}</span>
              <small>{state.clips.filter((clip) => clip.groupId === selected.id).length} ITEMS</small>
            </div>
            <div className="section-body">
              <label className="text-editor-field">
                <span>{t("名前")}</span>
                <Input
                  aria-label={t("グループ名")}
                  value={selected.name}
                  onChange={(event) =>
                    controller.updateClip(selected.id, { name: event.target.value || t("グループ") })
                  }
                />
              </label>
              <div className="field-grid">
                <NumberField
                  label="開始"
                  value={selected.start}
                  suffix="s"
                  onChange={(start) =>
                    controller.resizeTimelineGroup(
                      selected.id,
                      start,
                      selected.y,
                      selected.duration,
                      selected.groupHeight ?? 156,
                    )
                  }
                />
                <NumberField
                  label="長さ"
                  value={selected.duration}
                  suffix="s"
                  onChange={(duration) =>
                    controller.resizeTimelineGroup(
                      selected.id,
                      selected.start,
                      selected.y,
                      duration,
                      selected.groupHeight ?? 156,
                    )
                  }
                />
              </div>
              <div className="field-grid">
                <NumberField
                  label="上端"
                  value={selected.y}
                  suffix="px"
                  onChange={(y) =>
                    controller.resizeTimelineGroup(
                      selected.id,
                      selected.start,
                      y,
                      selected.duration,
                      selected.groupHeight ?? 156,
                    )
                  }
                />
                <NumberField
                  label="高さ"
                  value={selected.groupHeight ?? 156}
                  suffix="px"
                  onChange={(height) =>
                    controller.resizeTimelineGroup(selected.id, selected.start, selected.y, selected.duration, height)
                  }
                />
              </div>
              <small>
                {t(
                  "境界をまたぐ配置は禁止されます。オブジェクトは完全に内側へ入ると自動的にこのグループへ所属し、外側へ出ると所属が解除されます。",
                )}
              </small>
            </div>
          </div>
        ) : (
          <SelectedClipProperties selected={selected} asset={asset} state={state} controller={controller} />
        )}
      </div>
    </section>
  );
}
