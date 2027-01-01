import { SceneKeyframeEditor } from "./keyframes";

import { NumberField, TextureField } from "./fields";
import { THREE_RAD_TO_DEG } from "./options";
import { Disclosure } from "../ui/disclosure";

import { Checkbox, Select } from "../ui/fields";
import { Add16Regular as Plus, Camera16Regular as Camera, Delete16Regular as Trash2 } from "@fluentui/react-icons";
import { Button } from "../ui/button";

import { ColorPickerField } from "../ui/color-picker-field";

import { COMPOSITION_SIZE_PRESETS } from "../../core/domain/composition-size";
import { useI18n } from "../../core/i18n";
import type { BackgroundObject, EditorState } from "../../core/domain/editor-types";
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
export function BackgroundProperties({
  background,
  state,
  controller,
}: {
  background: BackgroundObject;
  state: InspectorState;
  controller: EditorController;
}) {
  const { t } = useI18n();
  return (
    <div className="inspector-section background-inspector">
      <div className="section-title">
        <span>{t("背景")}</span>
        <small>THREE.SCENE</small>
      </div>
      <div className="section-body">
        <label className="select-field">
          <span>{t("サイズ")}</span>
          <Select
            aria-label={t("サイズプリセット")}
            value={
              COMPOSITION_SIZE_PRESETS.some(
                ({ width, height }) => width === background.width && height === background.height,
              )
                ? `${background.width}x${background.height}`
                : "custom"
            }
            onChange={(event) => {
              const [width, height] = event.target.value.split("x").map(Number);
              if (Number.isFinite(width) && Number.isFinite(height)) controller.updateBackgroundSize(width, height);
            }}
          >
            {COMPOSITION_SIZE_PRESETS.map(({ width, height }) => (
              <option key={`${width}x${height}`} value={`${width}x${height}`}>
                {width} × {height}
              </option>
            ))}
            {!COMPOSITION_SIZE_PRESETS.some(
              ({ width, height }) => width === background.width && height === background.height,
            ) && <option value="custom">{t("カスタム")}</option>}
          </Select>
        </label>
        <div className="field-grid composition-size-fields">
          <NumberField
            label="幅"
            value={background.width}
            suffix="px"
            onChange={(width) => controller.updateBackgroundSize(width, background.height)}
          />
          <NumberField
            label="高さ"
            value={background.height}
            suffix="px"
            onChange={(height) => controller.updateBackgroundSize(background.width, height)}
          />
        </div>
        <ColorPickerField
          className="color-field"
          label={t("背景色")}
          aria-label={t("背景色")}
          value={`#${background.color.toString(16).padStart(6, "0")}`}
          onChange={(value) => controller.updateBackground({ color: Number.parseInt(value.slice(1), 16) })}
        />
        <TextureField
          label="背景テクスチャ"
          assets={state.assets}
          value={background.scene.background.backgroundAssetId}
          onChange={(backgroundAssetId) =>
            controller.updateSceneSettings({ background: { ...background.scene.background, backgroundAssetId } })
          }
        />
        <TextureField
          label="環境マップ"
          assets={state.assets}
          value={background.scene.background.environmentAssetId}
          onChange={(environmentAssetId) =>
            controller.updateSceneSettings({ background: { ...background.scene.background, environmentAssetId } })
          }
        />
        <div className="field-grid">
          <NumberField
            label="環境強度"
            value={background.scene.background.environmentIntensity}
            onChange={(environmentIntensity) =>
              controller.updateSceneSettings({
                background: { ...background.scene.background, environmentIntensity },
              })
            }
          />
          <NumberField
            label="環境回転"
            value={background.scene.background.environmentRotation}
            suffix="°"
            onChange={(environmentRotation) =>
              controller.updateSceneSettings({
                background: { ...background.scene.background, environmentRotation },
              })
            }
          />
        </div>
        <NumberField
          label="背景ぼかし"
          value={background.scene.background.backgroundBlurriness}
          onChange={(backgroundBlurriness) =>
            controller.updateSceneSettings({
              background: { ...background.scene.background, backgroundBlurriness },
            })
          }
        />
        <div className="text-decoration-title camera-object-heading">
          <span>{t("カメラ")}</span>
          <Button size="sm" variant="ghost" onClick={() => controller.setPreviewView("camera")}>
            <Camera /> {t("プレビューを開く")}
          </Button>
        </div>
        <div className="camera-selector-row">
          <Select
            aria-label={t("編集するカメラ")}
            value={background.scene.camera.id}
            onChange={(event) => controller.selectCamera(event.target.value)}
          >
            {(background.scene.cameras ?? [background.scene.camera]).map((camera) => (
              <option key={camera.id} value={camera.id}>
                {camera.name}
              </option>
            ))}
          </Select>
          <Button size="icon" variant="ghost" aria-label={t("カメラを追加")} onClick={controller.addCamera}>
            <Plus />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("現在のカメラを削除")}
            disabled={(background.scene.cameras?.length ?? 1) <= 1}
            onClick={controller.removeCurrentCamera}
          >
            <Trash2 />
          </Button>
        </div>
        <Disclosure
          className="camera-cuts"
          title={
            <>
              {t("カメラカット")} <small>{background.scene.cameraCuts?.length ?? 0}</small>
            </>
          }
        >
          <div>
            <Button size="sm" onClick={controller.addCameraCut}>
              <Plus />
              {t("現在位置にカット")}
            </Button>
            {(background.scene.cameraCuts ?? []).map((cut) => (
              <div className="camera-cut-row" key={cut.id}>
                <Button variant="ghost" onClick={() => controller.setTime(cut.time)}>
                  {cut.time.toFixed(2)}s
                </Button>
                <span>
                  {(background.scene.cameras ?? [background.scene.camera]).find((camera) => camera.id === cut.cameraId)
                    ?.name ?? t("不明なカメラ")}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("カメラカットを削除")}
                  onClick={() => controller.removeCameraCut(cut.id)}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>
        </Disclosure>
        <label className="select-field">
          <span>{t("投影")}</span>
          <Select
            aria-label={t("カメラ投影")}
            value={background.scene.camera.projection}
            onChange={(event) =>
              controller.updateSceneSettings({
                camera: {
                  ...background.scene.camera,
                  projection: event.target.value as "orthographic" | "perspective",
                },
              })
            }
          >
            <option value="orthographic">Orthographic</option>
            <option value="perspective">Perspective</option>
          </Select>
        </label>
        <div className="field-grid">
          <NumberField
            label="画角"
            value={background.scene.camera.fov}
            suffix="°"
            onChange={(fov) => controller.updateSceneSettings({ camera: { ...background.scene.camera, fov } })}
          />
          <NumberField
            label="ズーム"
            value={background.scene.camera.zoom}
            onChange={(zoom) => controller.updateSceneSettings({ camera: { ...background.scene.camera, zoom } })}
          />
        </div>
        <NumberField
          label="平行投影の高さ"
          value={background.scene.camera.orthographicHeight}
          onChange={(orthographicHeight) =>
            controller.updateSceneSettings({ camera: { ...background.scene.camera, orthographicHeight } })
          }
        />
        <div className="field-grid">
          <NumberField
            label="Near"
            value={background.scene.camera.near}
            onChange={(near) => controller.updateSceneSettings({ camera: { ...background.scene.camera, near } })}
          />
          <NumberField
            label="Far"
            value={background.scene.camera.far}
            onChange={(far) => controller.updateSceneSettings({ camera: { ...background.scene.camera, far } })}
          />
        </div>
        <div className="text-decoration-title">{t("カメラ位置")}</div>
        <div className="field-grid transform-position-grid">
          {([0, 1, 2] as const).map((axis) => (
            <NumberField
              key={axis}
              label={["X", "Y", "Z"][axis]}
              value={background.scene.camera.position[axis]}
              onChange={(value) => controller.updateCameraPositionAxis(axis, value)}
            />
          ))}
        </div>
        <div className="text-decoration-title">{t("注視点")}</div>
        <div className="field-grid transform-position-grid">
          {([0, 1, 2] as const).map((axis) => (
            <NumberField
              key={axis}
              label={["X", "Y", "Z"][axis]}
              value={background.scene.camera.target[axis]}
              onChange={(value) => {
                const target = [...background.scene.camera.target] as [number, number, number];
                target[axis] = value;
                controller.updateSceneSettings({ camera: { ...background.scene.camera, target } });
              }}
            />
          ))}
        </div>
        <label className="select-field">
          <span>{t("トーンマップ")}</span>
          <Select
            aria-label={t("トーンマッピング")}
            value={background.scene.renderer.toneMapping}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: {
                  ...background.scene.renderer,
                  toneMapping: event.target.value as typeof background.scene.renderer.toneMapping,
                },
              })
            }
          >
            <option value="none">{t("なし")}</option>
            <option value="linear">Linear</option>
            <option value="reinhard">Reinhard</option>
            <option value="cineon">Cineon</option>
            <option value="aces">ACES</option>
            <option value="agx">AgX</option>
            <option value="neutral">Neutral</option>
          </Select>
        </label>
        <NumberField
          label="露出"
          value={background.scene.renderer.exposure}
          onChange={(exposure) =>
            controller.updateSceneSettings({ renderer: { ...background.scene.renderer, exposure } })
          }
        />
        <label className="select-field">
          <span>{t("出力バッファ")}</span>
          <Select
            value={background.scene.renderer.outputBuffer}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: {
                  ...background.scene.renderer,
                  outputBuffer: event.target.value as "uint8" | "float16",
                },
              })
            }
          >
            <option value="uint8">8-bit</option>
            <option value="float16">16-bit float (HDR)</option>
          </Select>
        </label>
        <label className="checkbox-field">
          <Checkbox
            checked={background.scene.renderer.antialias}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: { ...background.scene.renderer, antialias: event.target.checked },
              })
            }
          />{" "}
          MSAA
        </label>
        <NumberField
          label="MSAAサンプル"
          value={background.scene.renderer.samples}
          onChange={(samples) =>
            controller.updateSceneSettings({
              renderer: { ...background.scene.renderer, samples: Math.max(0, Math.min(4, Math.floor(samples))) },
            })
          }
        />
        <label className="checkbox-field">
          <Checkbox
            checked={background.scene.renderer.shadows}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: { ...background.scene.renderer, shadows: event.target.checked },
              })
            }
          />{" "}
          {t("シャドウ")}
        </label>
        <label className="select-field">
          <span>{t("影フィルタ")}</span>
          <Select
            value={background.scene.renderer.shadowType}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: {
                  ...background.scene.renderer,
                  shadowType: event.target.value as typeof background.scene.renderer.shadowType,
                },
              })
            }
          >
            <option value="basic">Basic</option>
            <option value="pcf">PCF</option>
            <option value="pcfSoft">PCF Soft</option>
            <option value="vsm">VSM</option>
          </Select>
        </label>
        <label className="checkbox-field">
          <Checkbox
            checked={background.scene.renderer.transparentBackground}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: { ...background.scene.renderer, transparentBackground: event.target.checked },
              })
            }
          />{" "}
          {t("透明背景")}
        </label>
        {background.scene.renderer.transparentBackground && (
          <NumberField
            label="背景アルファ"
            value={background.scene.background.alpha}
            onChange={(alpha) =>
              controller.updateSceneSettings({
                background: { ...background.scene.background, alpha: Math.max(0, Math.min(1, alpha)) },
              })
            }
          />
        )}
        <div className="text-decoration-title">{t("ポストプロセス")}</div>
        <label className="checkbox-field">
          <Checkbox
            checked={background.scene.renderer.postProcessing}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: { ...background.scene.renderer, postProcessing: event.target.checked },
              })
            }
          />{" "}
          RenderPipeline
        </label>
        <label className="checkbox-field">
          <Checkbox
            checked={background.scene.renderer.fxaa}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: {
                  ...background.scene.renderer,
                  fxaa: event.target.checked,
                  ...(event.target.checked ? { postProcessing: true } : {}),
                },
              })
            }
          />{" "}
          FXAA
        </label>
        <div className="field-grid">
          <NumberField
            label="Bloom"
            value={background.scene.renderer.bloomStrength}
            onChange={(bloomStrength) =>
              controller.updateSceneSettings({
                renderer: { ...background.scene.renderer, bloomStrength: Math.max(0, bloomStrength) },
              })
            }
          />
          <NumberField
            label="半径"
            value={background.scene.renderer.bloomRadius}
            onChange={(bloomRadius) =>
              controller.updateSceneSettings({ renderer: { ...background.scene.renderer, bloomRadius } })
            }
          />
        </div>
        <NumberField
          label="Bloomしきい値"
          value={background.scene.renderer.bloomThreshold}
          onChange={(bloomThreshold) =>
            controller.updateSceneSettings({ renderer: { ...background.scene.renderer, bloomThreshold } })
          }
        />
        <label className="checkbox-field">
          <Checkbox
            checked={background.scene.renderer.gtaoEnabled ?? false}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: {
                  ...background.scene.renderer,
                  gtaoEnabled: event.target.checked,
                  ...(event.target.checked ? { postProcessing: true } : {}),
                },
              })
            }
          />{" "}
          GTAO
        </label>
        {background.scene.renderer.gtaoEnabled && (
          <>
            <div className="field-grid">
              <NumberField
                label="GTAO 半径"
                value={background.scene.renderer.gtaoRadius ?? 0.25}
                onChange={(gtaoRadius) =>
                  controller.updateSceneSettings({
                    renderer: { ...background.scene.renderer, gtaoRadius: Math.max(0.001, gtaoRadius) },
                  })
                }
              />
              <NumberField
                label="厚み"
                value={background.scene.renderer.gtaoThickness ?? 1}
                onChange={(gtaoThickness) =>
                  controller.updateSceneSettings({
                    renderer: { ...background.scene.renderer, gtaoThickness: Math.max(0.001, gtaoThickness) },
                  })
                }
              />
            </div>
            <div className="field-grid">
              <NumberField
                label="強度"
                value={background.scene.renderer.gtaoScale ?? 1}
                onChange={(gtaoScale) =>
                  controller.updateSceneSettings({
                    renderer: { ...background.scene.renderer, gtaoScale: Math.max(0, gtaoScale) },
                  })
                }
              />
              <NumberField
                label="サンプル"
                value={background.scene.renderer.gtaoSamples ?? 16}
                onChange={(gtaoSamples) =>
                  controller.updateSceneSettings({
                    renderer: {
                      ...background.scene.renderer,
                      gtaoSamples: Math.max(1, Math.min(32, Math.floor(gtaoSamples))),
                    },
                  })
                }
              />
            </div>
          </>
        )}
        <label className="checkbox-field">
          <Checkbox
            checked={background.scene.renderer.depthOfFieldEnabled ?? false}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: {
                  ...background.scene.renderer,
                  depthOfFieldEnabled: event.target.checked,
                  ...(event.target.checked ? { postProcessing: true } : {}),
                },
              })
            }
          />{" "}
          {t("被写界深度")}
        </label>
        {background.scene.renderer.depthOfFieldEnabled && (
          <>
            <div className="field-grid">
              <NumberField
                label="焦点距離"
                value={background.scene.renderer.depthOfFieldFocusDistance ?? 10}
                onChange={(depthOfFieldFocusDistance) =>
                  controller.updateSceneSettings({
                    renderer: {
                      ...background.scene.renderer,
                      depthOfFieldFocusDistance: Math.max(0, depthOfFieldFocusDistance),
                    },
                  })
                }
              />
              <NumberField
                label="焦点幅"
                value={background.scene.renderer.depthOfFieldFocalLength ?? 1}
                onChange={(depthOfFieldFocalLength) =>
                  controller.updateSceneSettings({
                    renderer: {
                      ...background.scene.renderer,
                      depthOfFieldFocalLength: Math.max(0.001, depthOfFieldFocalLength),
                    },
                  })
                }
              />
            </div>
            <NumberField
              label="ボケ量"
              value={background.scene.renderer.depthOfFieldBokehScale ?? 1}
              onChange={(depthOfFieldBokehScale) =>
                controller.updateSceneSettings({
                  renderer: {
                    ...background.scene.renderer,
                    depthOfFieldBokehScale: Math.max(0, depthOfFieldBokehScale),
                  },
                })
              }
            />
          </>
        )}
        <label className="checkbox-field">
          <Checkbox
            checked={background.scene.renderer.motionBlurEnabled ?? false}
            onChange={(event) =>
              controller.updateSceneSettings({
                renderer: {
                  ...background.scene.renderer,
                  motionBlurEnabled: event.target.checked,
                  ...(event.target.checked ? { postProcessing: true } : {}),
                },
              })
            }
          />{" "}
          Motion Blur
        </label>
        {background.scene.renderer.motionBlurEnabled && (
          <NumberField
            label="Motionサンプル"
            value={background.scene.renderer.motionBlurSamples ?? 12}
            onChange={(motionBlurSamples) =>
              controller.updateSceneSettings({
                renderer: {
                  ...background.scene.renderer,
                  motionBlurSamples: Math.max(2, Math.min(32, Math.floor(motionBlurSamples))),
                },
              })
            }
          />
        )}
        <label className="checkbox-field">
          <Checkbox
            checked={background.scene.background.fogEnabled}
            onChange={(event) =>
              controller.updateSceneSettings({
                background: { ...background.scene.background, fogEnabled: event.target.checked },
              })
            }
          />{" "}
          Fog
        </label>
        <ColorPickerField
          className="color-field"
          label={t("Fog色")}
          value={`#${background.scene.background.fogColor.toString(16).padStart(6, "0")}`}
          onChange={(value) =>
            controller.updateSceneSettings({
              background: { ...background.scene.background, fogColor: Number.parseInt(value.slice(1), 16) },
            })
          }
        />
        <div className="field-grid">
          <NumberField
            label="Fog Near"
            value={background.scene.background.fogNear}
            onChange={(fogNear) =>
              controller.updateSceneSettings({ background: { ...background.scene.background, fogNear } })
            }
          />
          <NumberField
            label="Fog Far"
            value={background.scene.background.fogFar}
            onChange={(fogFar) =>
              controller.updateSceneSettings({ background: { ...background.scene.background, fogFar } })
            }
          />
        </div>
        <div className="text-decoration-title">
          {t("ライト")}{" "}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("ライトを追加")}
            onClick={() =>
              controller.updateSceneSettings({
                lights: [
                  ...background.scene.lights,
                  {
                    id: crypto.randomUUID(),
                    kind: "point",
                    color: 0xffffff,
                    intensity: 2,
                    position: [2, 3, 4],
                    distance: 0,
                    decay: 2,
                    castShadow: true,
                  },
                ],
              })
            }
          >
            <Plus />
          </Button>
        </div>
        {background.scene.lights.map((light) => (
          <div className="light-editor" key={light.id}>
            <div className="field-grid">
              <label className="select-field">
                <span>{t("種類")}</span>
                <Select
                  value={light.kind}
                  onChange={(event) =>
                    controller.updateSceneSettings({
                      lights: background.scene.lights.map((item) =>
                        item.id === light.id ? { ...item, kind: event.target.value as typeof light.kind } : item,
                      ),
                    })
                  }
                >
                  {["ambient", "hemisphere", "directional", "point", "spot", "rectArea"].map((kind) => (
                    <option value={kind} key={kind}>
                      {kind}
                    </option>
                  ))}
                </Select>
              </label>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("{kind}ライトを削除", { kind: light.kind })}
                onClick={() =>
                  controller.updateSceneSettings({
                    lights: background.scene.lights.filter((item) => item.id !== light.id),
                  })
                }
              >
                <Trash2 />
              </Button>
            </div>
            <div className="field-grid">
              <NumberField
                label="強度"
                value={light.intensity}
                onChange={(intensity) =>
                  controller.updateSceneSettings({
                    lights: background.scene.lights.map((item) =>
                      item.id === light.id ? { ...item, intensity } : item,
                    ),
                  })
                }
              />
              <ColorPickerField
                className="compact-color-field"
                label={t("色")}
                value={`#${light.color.toString(16).padStart(6, "0")}`}
                onChange={(value) =>
                  controller.updateSceneSettings({
                    lights: background.scene.lights.map((item) =>
                      item.id === light.id ? { ...item, color: Number.parseInt(value.slice(1), 16) } : item,
                    ),
                  })
                }
              />
            </div>
            {light.kind === "hemisphere" && (
              <ColorPickerField
                className="color-field"
                label={t("地面色")}
                value={`#${(light.groundColor ?? 0x303040).toString(16).padStart(6, "0")}`}
                onChange={(value) =>
                  controller.updateSceneSettings({
                    lights: background.scene.lights.map((item) =>
                      item.id === light.id ? { ...item, groundColor: Number.parseInt(value.slice(1), 16) } : item,
                    ),
                  })
                }
              />
            )}
            <div className="field-grid transform-position-grid">
              {([0, 1, 2] as const).map((axis) => (
                <NumberField
                  key={axis}
                  label={["X", "Y", "Z"][axis]}
                  value={light.position[axis]}
                  onChange={(value) => {
                    const position = [...light.position] as [number, number, number];
                    position[axis] = value;
                    controller.updateSceneSettings({
                      lights: background.scene.lights.map((item) =>
                        item.id === light.id ? { ...item, position } : item,
                      ),
                    });
                  }}
                />
              ))}
            </div>
            {(light.kind === "directional" || light.kind === "spot" || light.kind === "rectArea") && (
              <>
                <small>{t("ターゲット")}</small>
                <div className="field-grid transform-position-grid">
                  {([0, 1, 2] as const).map((axis) => (
                    <NumberField
                      key={axis}
                      label={["X", "Y", "Z"][axis]}
                      value={(light.target ?? [0, 0, 0])[axis]}
                      onChange={(value) => {
                        const target = [...(light.target ?? [0, 0, 0])] as [number, number, number];
                        target[axis] = value;
                        controller.updateSceneSettings({
                          lights: background.scene.lights.map((item) =>
                            item.id === light.id ? { ...item, target } : item,
                          ),
                        });
                      }}
                    />
                  ))}
                </div>
              </>
            )}
            {(light.kind === "point" || light.kind === "spot") && (
              <div className="field-grid">
                <NumberField
                  label="距離"
                  value={light.distance ?? 0}
                  onChange={(distance) =>
                    controller.updateSceneSettings({
                      lights: background.scene.lights.map((item) =>
                        item.id === light.id ? { ...item, distance } : item,
                      ),
                    })
                  }
                />
                <NumberField
                  label="減衰"
                  value={light.decay ?? 2}
                  onChange={(decay) =>
                    controller.updateSceneSettings({
                      lights: background.scene.lights.map((item) => (item.id === light.id ? { ...item, decay } : item)),
                    })
                  }
                />
              </div>
            )}
            {light.kind === "spot" && (
              <div className="field-grid">
                <NumberField
                  label="角度"
                  value={THREE_RAD_TO_DEG * (light.angle ?? Math.PI / 3)}
                  suffix="°"
                  onChange={(angle) =>
                    controller.updateSceneSettings({
                      lights: background.scene.lights.map((item) =>
                        item.id === light.id ? { ...item, angle: angle / THREE_RAD_TO_DEG } : item,
                      ),
                    })
                  }
                />
                <NumberField
                  label="半影"
                  value={light.penumbra ?? 0}
                  onChange={(penumbra) =>
                    controller.updateSceneSettings({
                      lights: background.scene.lights.map((item) =>
                        item.id === light.id ? { ...item, penumbra } : item,
                      ),
                    })
                  }
                />
              </div>
            )}
            {light.kind === "rectArea" && (
              <div className="field-grid">
                <NumberField
                  label="幅"
                  value={light.width ?? 4}
                  onChange={(width) =>
                    controller.updateSceneSettings({
                      lights: background.scene.lights.map((item) => (item.id === light.id ? { ...item, width } : item)),
                    })
                  }
                />
                <NumberField
                  label="高さ"
                  value={light.height ?? 4}
                  onChange={(height) =>
                    controller.updateSceneSettings({
                      lights: background.scene.lights.map((item) =>
                        item.id === light.id ? { ...item, height } : item,
                      ),
                    })
                  }
                />
              </div>
            )}
            {(light.kind === "directional" || light.kind === "point" || light.kind === "spot") && (
              <label className="checkbox-field">
                <Checkbox
                  checked={light.castShadow ?? false}
                  onChange={(event) =>
                    controller.updateSceneSettings({
                      lights: background.scene.lights.map((item) =>
                        item.id === light.id ? { ...item, castShadow: event.target.checked } : item,
                      ),
                    })
                  }
                />{" "}
                {t("影を落とす")}
              </label>
            )}
          </div>
        ))}
        <SceneKeyframeEditor scene={background.scene} currentTime={state.currentTime} fps={state.fps} />
      </div>
    </div>
  );
}
