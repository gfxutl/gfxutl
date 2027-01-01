import { ClipPropertyActionStack } from "./clip-property-actions";

import { ModelAnimationRigEditor } from "./model-animation-rig";
import { ShapePathEditor, NumberField, TextureField } from "./fields";
import { GEOMETRY_OPTIONS, isVisualClip } from "./options";

import { Checkbox, Input, Select, Textarea } from "../ui/fields";
import { Eye16Regular as Eye, EyeOff16Regular as EyeOff } from "@fluentui/react-icons";
import { Button } from "../ui/button";
import { Slider } from "../ui/slider";
import { ColorPickerField } from "../ui/color-picker-field";
import { FontPicker } from "../font-picker";
import { Text2DFormatting } from "../text2d-formatting";

import { MAX_TEXT_LETTER_SPACING, MIN_TEXT_LETTER_SPACING, clampTextLetterSpacing } from "../../core/interface";
import type { MaterialKind } from "../../core/interface";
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
            <label className="text-editor-field">
              <span>{t("内容")}</span>
              <Textarea
                aria-label={t("テキスト内容")}
                value={selected.text ?? selected.name}
                onChange={(event) =>
                  controller.updateClip(selected.id, {
                    text: event.target.value,
                    name:
                      event.target.value.split("\n")[0].slice(0, 36) ||
                      (selected.textMode === "2d" ? "2D Text" : "3D Text"),
                  })
                }
              />
            </label>
            <FontPicker
              fonts={state.fonts}
              value={selected.fontId}
              variations={selected.fontVariations}
              onOpen={controller.loadFonts}
              loadPreview={controller.loadFontPreview}
              loadVariationAxes={controller.loadFontVariationAxes}
              onChange={(fontId) => void controller.setTextFont(selected.id, fontId)}
              onVariationsChange={(variations) => void controller.setTextFontVariations(selected.id, variations)}
            />
            <label className="range-field">
              <span>{t("文字間隔")}</span>
              <Slider
                aria-label={t("文字間隔")}
                value={clampTextLetterSpacing(selected.letterSpacing ?? 0)}
                min={MIN_TEXT_LETTER_SPACING}
                max={MAX_TEXT_LETTER_SPACING}
                step={1}
                onChange={(event) =>
                  controller.updateClip(selected.id, {
                    letterSpacing: clampTextLetterSpacing(Number(event.target.value)),
                  })
                }
              />
              <output>{clampTextLetterSpacing(selected.letterSpacing ?? 0)}%</output>
            </label>
            {selected.textMode === "2d" && (
              <Text2DFormatting clip={selected} onChange={(patch) => controller.updateClip(selected.id, patch)} />
            )}
            <div className="field-grid">
              <NumberField
                label="サイズ"
                value={selected.fontSize ?? 1.2}
                onChange={(value) => controller.updateClip(selected.id, { fontSize: Math.max(0.01, value) })}
              />
              {selected.textMode !== "2d" && (
                <NumberField
                  label="奥行き"
                  value={selected.textDepth ?? 0.12}
                  onChange={(value) => controller.updateClip(selected.id, { textDepth: Math.max(0, value) })}
                />
              )}
            </div>
            <ColorPickerField
              key={selected.id}
              className="color-field"
              label={t("色")}
              aria-label={t("テキスト色")}
              value={`#${(selected.textColor ?? 0x202020).toString(16).padStart(6, "0")}`}
              onChange={(value) =>
                controller.updateClip(selected.id, { textColor: Number.parseInt(value.slice(1), 16) })
              }
            />
            <div className="text-decoration-title">{t("枠線")}</div>
            <div className="field-grid">
              <NumberField
                label="太さ"
                value={selected.textOutlineWidth ?? (selected.textMode === "2d" ? 0 : 0.02)}
                suffix={selected.textMode === "2d" ? "px" : ""}
                minimum={0}
                step={selected.textMode === "2d" ? 0.5 : undefined}
                onChange={(value) => controller.updateClip(selected.id, { textOutlineWidth: Math.max(0, value) })}
              />
              <ColorPickerField
                key={selected.id}
                className="compact-color-field"
                label={t("色")}
                aria-label={t("枠線色")}
                value={`#${(selected.textOutlineColor ?? 0xffffff).toString(16).padStart(6, "0")}`}
                onChange={(value) =>
                  controller.updateClip(selected.id, { textOutlineColor: Number.parseInt(value.slice(1), 16) })
                }
              />
            </div>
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
            <small>WebGPU: StorageBuffer compute / WebGL2: CPU fallback</small>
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
                {GEOMETRY_OPTIONS.map(({ kind, className }) => (
                  <option value={kind} key={kind}>
                    {className}
                  </option>
                ))}
              </Select>
            </label>
            {selected.geometry?.kind === "shape" && (
              <ShapePathEditor
                points={selected.geometry.points2D ?? []}
                onChange={(points2D) =>
                  controller.updateClip(selected.id, { geometry: { ...selected.geometry!, points2D } })
                }
              />
            )}
            <label className="select-field">
              <span>{t("描画方式")}</span>
              <Select
                value={selected.primitive ?? "mesh"}
                onChange={(event) =>
                  controller.updateClip(selected.id, {
                    primitive: event.target.value as NonNullable<typeof selected.primitive>,
                  })
                }
              >
                <option value="mesh">Mesh</option>
                <option value="points">Points</option>
                <option value="line">LineSegments</option>
                <option value="sprite">Sprite</option>
              </Select>
            </label>
            <label className="select-field">
              <span>{t("材質")}</span>
              <Select
                aria-label={t("マテリアル種類")}
                value={selected.material?.kind ?? "standard"}
                onChange={(event) =>
                  controller.updateClip(selected.id, {
                    material: { ...selected.material, kind: event.target.value as MaterialKind },
                  })
                }
              >
                {["basic", "lambert", "phong", "standard", "physical", "toon", "normal"].map((kind) => (
                  <option value={kind} key={kind}>
                    {kind}
                  </option>
                ))}
              </Select>
            </label>
            <ColorPickerField
              key={selected.id}
              className="color-field"
              label={t("色")}
              aria-label={t("オブジェクト色")}
              value={`#${(selected.material?.color ?? selected.textColor ?? 0x3d73a0).toString(16).padStart(6, "0")}`}
              onChange={(value) =>
                controller.updateClip(selected.id, {
                  material: { ...selected.material, color: Number.parseInt(value.slice(1), 16) },
                })
              }
            />
            <div className="field-grid">
              <ColorPickerField
                key={selected.id}
                className="compact-color-field"
                label={t("発光")}
                value={`#${(selected.material?.emissive ?? 0).toString(16).padStart(6, "0")}`}
                onChange={(value) =>
                  controller.updateClip(selected.id, {
                    material: { ...selected.material, emissive: Number.parseInt(value.slice(1), 16) },
                  })
                }
              />
              <NumberField
                label="発光強度"
                value={selected.material?.emissiveIntensity ?? 1}
                onChange={(emissiveIntensity) =>
                  controller.updateClip(selected.id, { material: { ...selected.material, emissiveIntensity } })
                }
              />
            </div>
            <div className="text-decoration-title">{t("PBRテクスチャ")}</div>
            <TextureField
              label="Base Color"
              assets={state.assets}
              value={selected.material?.mapAssetId}
              onChange={(mapAssetId) =>
                controller.updateClip(selected.id, { material: { ...selected.material, mapAssetId } })
              }
            />
            <TextureField
              label="Normal"
              assets={state.assets}
              value={selected.material?.normalMapAssetId}
              onChange={(normalMapAssetId) =>
                controller.updateClip(selected.id, { material: { ...selected.material, normalMapAssetId } })
              }
            />
            <TextureField
              label="Roughness"
              assets={state.assets}
              value={selected.material?.roughnessMapAssetId}
              onChange={(roughnessMapAssetId) =>
                controller.updateClip(selected.id, { material: { ...selected.material, roughnessMapAssetId } })
              }
            />
            <TextureField
              label="Metalness"
              assets={state.assets}
              value={selected.material?.metalnessMapAssetId}
              onChange={(metalnessMapAssetId) =>
                controller.updateClip(selected.id, { material: { ...selected.material, metalnessMapAssetId } })
              }
            />
            <TextureField
              label="Emissive"
              assets={state.assets}
              value={selected.material?.emissiveMapAssetId}
              onChange={(emissiveMapAssetId) =>
                controller.updateClip(selected.id, { material: { ...selected.material, emissiveMapAssetId } })
              }
            />
            <TextureField
              label="Alpha"
              assets={state.assets}
              value={selected.material?.alphaMapAssetId}
              onChange={(alphaMapAssetId) =>
                controller.updateClip(selected.id, { material: { ...selected.material, alphaMapAssetId } })
              }
            />
            <TextureField
              label="AO"
              assets={state.assets}
              value={selected.material?.aoMapAssetId}
              onChange={(aoMapAssetId) =>
                controller.updateClip(selected.id, { material: { ...selected.material, aoMapAssetId } })
              }
            />
            <div className="field-grid">
              <NumberField
                label="粗さ"
                value={selected.material?.roughness ?? 0.55}
                onChange={(roughness) =>
                  controller.updateClip(selected.id, { material: { ...selected.material, roughness } })
                }
              />
              <NumberField
                label="金属度"
                value={selected.material?.metalness ?? 0.08}
                onChange={(metalness) =>
                  controller.updateClip(selected.id, { material: { ...selected.material, metalness } })
                }
              />
            </div>
            {selected.primitive === "points" && (
              <div className="field-grid">
                <NumberField
                  label="点サイズ"
                  value={selected.material?.pointSize ?? 0.08}
                  onChange={(pointSize) =>
                    controller.updateClip(selected.id, { material: { ...selected.material, pointSize } })
                  }
                />
                <label className="checkbox-field">
                  <Checkbox
                    checked={selected.material?.sizeAttenuation ?? true}
                    onChange={(event) =>
                      controller.updateClip(selected.id, {
                        material: { ...selected.material, sizeAttenuation: event.target.checked },
                      })
                    }
                  />{" "}
                  {t("距離減衰")}
                </label>
              </div>
            )}
            {selected.material?.kind === "phong" && (
              <NumberField
                label="光沢"
                value={selected.material.shininess ?? 30}
                onChange={(shininess) =>
                  controller.updateClip(selected.id, { material: { ...selected.material, shininess } })
                }
              />
            )}
            {selected.material?.kind === "physical" && (
              <>
                <div className="field-grid">
                  <NumberField
                    label="クリアコート"
                    value={selected.material.clearcoat ?? 0}
                    onChange={(clearcoat) =>
                      controller.updateClip(selected.id, { material: { ...selected.material, clearcoat } })
                    }
                  />
                  <NumberField
                    label="透過"
                    value={selected.material.transmission ?? 0}
                    onChange={(transmission) =>
                      controller.updateClip(selected.id, { material: { ...selected.material, transmission } })
                    }
                  />
                </div>
                <div className="field-grid">
                  <NumberField
                    label="IOR"
                    value={selected.material.ior ?? 1.5}
                    onChange={(ior) => controller.updateClip(selected.id, { material: { ...selected.material, ior } })}
                  />
                  <NumberField
                    label="厚み"
                    value={selected.material.thickness ?? 0}
                    onChange={(thickness) =>
                      controller.updateClip(selected.id, { material: { ...selected.material, thickness } })
                    }
                  />
                </div>
              </>
            )}
            <label className="checkbox-field">
              <Checkbox
                checked={selected.castShadow ?? true}
                onChange={(event) => controller.updateClip(selected.id, { castShadow: event.target.checked })}
              />{" "}
              {t("影を落とす")}
            </label>
            <label className="checkbox-field">
              <Checkbox
                checked={selected.receiveShadow ?? true}
                onChange={(event) => controller.updateClip(selected.id, { receiveShadow: event.target.checked })}
              />{" "}
              {t("影を受ける")}
            </label>
            <label className="select-field">
              <span>{t("面")}</span>
              <Select
                value={selected.material?.side ?? "front"}
                onChange={(event) =>
                  controller.updateClip(selected.id, {
                    material: { ...selected.material, side: event.target.value as "front" | "back" | "double" },
                  })
                }
              >
                <option value="front">Front</option>
                <option value="back">Back</option>
                <option value="double">Double</option>
              </Select>
            </label>
            <label className="select-field">
              <span>{t("ブレンド")}</span>
              <Select
                value={selected.material?.blending ?? "normal"}
                onChange={(event) =>
                  controller.updateClip(selected.id, {
                    material: {
                      ...selected.material,
                      blending: event.target.value as NonNullable<typeof selected.material>["blending"],
                    },
                  })
                }
              >
                <option value="normal">Normal</option>
                <option value="add">Add</option>
                <option value="multiply">Multiply</option>
                <option value="subtract">Subtract</option>
                <option value="none">None</option>
              </Select>
            </label>
            <div className="field-grid">
              <label className="checkbox-field">
                <Checkbox
                  checked={selected.material?.wireframe ?? false}
                  onChange={(event) =>
                    controller.updateClip(selected.id, {
                      material: { ...selected.material, wireframe: event.target.checked },
                    })
                  }
                />{" "}
                Wireframe
              </label>
              <label className="checkbox-field">
                <Checkbox
                  checked={selected.material?.flatShading ?? false}
                  onChange={(event) =>
                    controller.updateClip(selected.id, {
                      material: { ...selected.material, flatShading: event.target.checked },
                    })
                  }
                />{" "}
                Flat
              </label>
            </div>
            <div className="field-grid">
              <label className="checkbox-field">
                <Checkbox
                  checked={selected.material?.depthTest ?? true}
                  onChange={(event) =>
                    controller.updateClip(selected.id, {
                      material: { ...selected.material, depthTest: event.target.checked },
                    })
                  }
                />{" "}
                Depth test
              </label>
              <label className="checkbox-field">
                <Checkbox
                  checked={selected.material?.depthWrite ?? true}
                  onChange={(event) =>
                    controller.updateClip(selected.id, {
                      material: { ...selected.material, depthWrite: event.target.checked },
                    })
                  }
                />{" "}
                Depth write
              </label>
            </div>
            <NumberField
              label="Alpha test"
              value={selected.material?.alphaTest ?? 0}
              onChange={(alphaTest) =>
                controller.updateClip(selected.id, { material: { ...selected.material, alphaTest } })
              }
            />
            <div className="text-decoration-title">{t("インスタンス")}</div>
            <div className="field-grid">
              <NumberField
                label="個数"
                value={selected.instanceCount ?? 1}
                onChange={(instanceCount) =>
                  controller.updateClip(selected.id, {
                    instanceCount: Math.max(1, Math.min(1_000, Math.floor(instanceCount))),
                  })
                }
              />
              <NumberField
                label="間隔"
                value={selected.instanceSpacing ?? 2.5}
                onChange={(instanceSpacing) => controller.updateClip(selected.id, { instanceSpacing })}
              />
            </div>
          </div>
        </div>
      )}
      <ClipPropertyActionStack clip={selected} allClips={state.clips} />
    </>
  );
}
