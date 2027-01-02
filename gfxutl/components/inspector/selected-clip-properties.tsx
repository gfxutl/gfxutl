import { BUILT_IN_OBJECT_PROPERTIES } from "../../core/modules/built-in-objects";
import { contributionProperties } from "../../core/modules/module-properties";
import { ModulePropertyFields } from "./module-property-fields";
import { useEditor } from "../../core/interface";
import { ClipPropertyActionStack } from "./clip-property-actions";

import { ModelAnimationRigEditor } from "./model-animation-rig";
import { NumberField } from "./fields";
import { GEOMETRY_OPTIONS, isVisualClip } from "./options";

import { Input, Select } from "../ui/fields";
import { Eye16Regular as Eye, EyeOff16Regular as EyeOff } from "@fluentui/react-icons";
import { Button } from "../ui/button";
import { ColorPickerField } from "../ui/color-picker-field";
import { Text2DFormatting } from "../text2d-formatting";

import { defaultThreeGeometry, type ThreeGeometryKind } from "../../core/protocol/three-geometry-catalog";

import { useI18n } from "../../core/i18n";
import type { TimelineClip, MediaAsset, EditorState } from "../../core/domain/editor-types";
import type { EditorController } from "../../core/interface/editor-controller";
export type InspectorState = Pick<
  EditorState,
  | "assets"
  | "background"
  | "backgroundSelected"
  | "clips"
  | "currentTime"
  | "duration"
  | "fonts"
  | "fps"
  | "selectedAssetId"
  | "selectedCameraKeyframeIds"
  | "selectedClipId"
>;
export function SelectedClipProperties({
  selected,
  asset,
  state,
  controller,
}: {
  selected: TimelineClip;
  asset?: MediaAsset;
  state: InspectorState;
  controller: EditorController;
}) {
  const { t } = useI18n();
  const { state: modules } = useEditor((state) => state.plugins);
  const moduleObject =
    selected.geometry?.kind === "module"
      ? modules
          .find((item) => item.id === selected.geometry?.module?.moduleId)
          ?.objects?.find((item) => item.id === selected.geometry?.module?.exportId)
      : undefined;
  const builtinKind =
    selected.kind === "title" ? (selected.textMode === "2d" ? "text2d" : "text") : (selected.geometry?.kind ?? "box");
  const definition = builtinKind === "module" ? moduleObject : BUILT_IN_OBJECT_PROPERTIES[builtinKind];
  const properties = definition ? contributionProperties(definition, "object") : {};
  return (
    <>
      <div className="property-base-heading">
        <span>{t("素体")}</span>
        <div>
          {isVisualClip(selected) && (
            <Button
              variant="ghost"
              type="button"
              className={`object-visibility-toggle ${selected.visible === false ? "off" : ""}`}
              aria-label={t("{name}を{state}にする", {
                name: selected.name,
                state: t(selected.visible === false ? "表示" : "非表示"),
              })}
              aria-pressed={selected.visible !== false}
              title={t(selected.visible === false ? "非表示（クリックで表示）" : "表示中（クリックで非表示）")}
              onClick={() => controller.updateClip(selected.id, { visible: selected.visible === false })}
            >
              {selected.visible === false ? <EyeOff /> : <Eye />}
              <span>{t(selected.visible === false ? "非表示" : "表示")}</span>
            </Button>
          )}
          <small>{selected.kind.toUpperCase()} OBJECT</small>
        </div>
      </div>
      {selected.kind === "filter" && (
        <div className="inspector-section filter-inspector">
          <div className="section-title">
            <span>{t("フィルター")}</span>
            <small>STACK OVERLAY</small>
          </div>
          <div className="section-body">
            <label className="text-editor-field">
              <span>{t("名前")}</span>
              <Input
                aria-label={t("フィルター名")}
                value={selected.name}
                onChange={(event) =>
                  controller.updateClip(selected.id, { name: event.target.value || t("フィルター") })
                }
              />
            </label>
            <div className="field-grid">
              <NumberField
                label="開始"
                value={selected.start}
                suffix="s"
                onChange={(start) => controller.resizeStaticClip(selected.id, start, selected.duration)}
              />
              <NumberField
                label="長さ"
                value={selected.duration}
                suffix="s"
                onChange={(duration) => controller.resizeStaticClip(selected.id, selected.start, duration)}
              />
            </div>
            <small>{t("時間が重なる下段のビジュアルオブジェクトへ、効果を上から順に適用します。")}</small>
          </div>
        </div>
      )}
      {selected.kind === "title" && (
        <div className="inspector-section text-inspector">
          <div className="section-title">
            <span>{selected.textMode === "2d" ? "2D Text" : "3D Text"}</span>
            <small>{selected.textMode === "2d" ? "CANVAS 2D" : "THREE.TEXT"}</small>
          </div>
          <div className="section-body">
            <ModulePropertyFields
              properties={Object.fromEntries(
                Object.entries(properties).filter(([, property]) => property.control !== "button"),
              )}
              data={selected}
              onChange={(key, value) => controller.updateObjectProperty(selected.id, key, value)}
              font={{
                fonts: state.fonts,
                value: selected.fontId,
                variations: selected.fontVariations,
                onOpen: controller.loadFonts,
                loadPreview: controller.loadFontPreview,
                loadVariationAxes: controller.loadFontVariationAxes,
                onChange: (fontId) => void controller.setTextFont(selected.id, fontId),
                onVariationsChange: (variations) => void controller.setTextFontVariations(selected.id, variations),
              }}
            />
            {selected.textMode === "2d" && (
              <Text2DFormatting clip={selected} onChange={(patch) => controller.updateClip(selected.id, patch)} />
            )}
          </div>
        </div>
      )}
      {selected.kind === "object" && asset?.kind === "model" && (
        <div className="inspector-section object-inspector">
          <div className="section-title">
            <span>{t("glTFモデル")}</span>
            <small>THREE.GLTF</small>
          </div>
          <div className="section-body">
            <div className="metadata-row">
              <span>{t("アセット")}</span>
              <strong>{asset.name}</strong>
            </div>
            <ModelAnimationRigEditor clip={selected} asset={asset} />
          </div>
        </div>
      )}
      {selected.kind === "object" && asset?.codec === "SVG" && (
        <div className="inspector-section object-inspector">
          <div className="section-title">
            <span>{t("SVGベクター")}</span>
            <small>THREE.SVG</small>
          </div>
          <div className="section-body">
            <div className="metadata-row">
              <span>{t("アセット")}</span>
              <strong>{asset.name}</strong>
            </div>
            <div className="metadata-row">
              <span>{t("サイズ")}</span>
              <strong>
                {asset.width} × {asset.height}
              </strong>
            </div>
          </div>
        </div>
      )}
      {selected.particleSystem && (
        <div className="inspector-section object-inspector">
          <div className="section-title">
            <span>{t("GPUパーティクル")}</span>
            <small>TSL COMPUTE</small>
          </div>
          <div className="section-body">
            <div className="field-grid">
              <NumberField
                label="粒子数"
                value={selected.particleSystem.count}
                onChange={(count) =>
                  controller.updateClip(selected.id, {
                    particleSystem: {
                      ...selected.particleSystem!,
                      count: Math.max(1, Math.min(100_000, Math.floor(count))),
                    },
                  })
                }
              />
              <NumberField
                label="点サイズ"
                value={selected.particleSystem.size}
                onChange={(size) =>
                  controller.updateClip(selected.id, {
                    particleSystem: { ...selected.particleSystem!, size: Math.max(0.001, size) },
                  })
                }
              />
            </div>
            <div className="field-grid">
              <NumberField
                label="広がり"
                value={selected.particleSystem.spread}
                onChange={(spread) =>
                  controller.updateClip(selected.id, { particleSystem: { ...selected.particleSystem!, spread } })
                }
              />
              <NumberField
                label="速度"
                value={selected.particleSystem.speed}
                onChange={(speed) =>
                  controller.updateClip(selected.id, { particleSystem: { ...selected.particleSystem!, speed } })
                }
              />
            </div>
            <ColorPickerField
              key={selected.id}
              className="color-field"
              label={t("色")}
              value={`#${selected.particleSystem.color.toString(16).padStart(6, "0")}`}
              onChange={(value) =>
                controller.updateClip(selected.id, {
                  particleSystem: { ...selected.particleSystem!, color: Number.parseInt(value.slice(1), 16) },
                })
              }
            />
            <small>WebGPU: StorageBuffer compute</small>
          </div>
        </div>
      )}
      {selected.kind === "object" && asset?.kind !== "model" && asset?.codec !== "SVG" && !selected.particleSystem && (
        <div className="inspector-section object-inspector">
          <div className="section-title">
            <span>{t("3Dオブジェクト")}</span>
            <small>THREE.PBR</small>
          </div>
          <div className="section-body">
            <label className="select-field">
              <span>{t("形状")}</span>
              <Select
                aria-label={t("ジオメトリ種類")}
                value={selected.geometry?.kind ?? "box"}
                onChange={(event) =>
                  controller.updateClip(selected.id, {
                    geometry: defaultThreeGeometry(
                      selected.geometry?.id ?? `${selected.id}:geometry`,
                      event.target.value as ThreeGeometryKind,
                    ),
                  })
                }
              >
                {selected.geometry?.kind === "module" && (
                  <option value="module">{moduleObject?.name ?? selected.name}</option>
                )}
                {GEOMETRY_OPTIONS.map(({ kind, className }) => (
                  <option value={kind} key={kind}>
                    {className}
                  </option>
                ))}
              </Select>
            </label>
            <ModulePropertyFields
              properties={properties}
              data={selected}
              assets={state.assets}
              onChange={(key, value) => controller.updateObjectProperty(selected.id, key, value)}
            />
          </div>
        </div>
      )}
      <ClipPropertyActionStack clip={selected} allClips={state.clips} />
    </>
  );
}
