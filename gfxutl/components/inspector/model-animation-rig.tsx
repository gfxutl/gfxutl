import { Checkbox, Select } from "../ui/fields";
import { Add16Regular as Plus, Delete16Regular as Trash2 } from "@fluentui/react-icons";
import { Button } from "../ui/button";

import { useEffect, useState } from "react";
import { useEditor } from "../../core/interface";
import type { MediaAsset, TimelineClip } from "../../core/interface";

import { useI18n } from "../../core/i18n";
import { NumberField } from "./fields";
export function ModelAnimationRigEditor({ clip, asset }: { clip: TimelineClip; asset: MediaAsset }) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const animationNames = asset.animationNames ?? [];
  const fallbackAnimation = clip.modelAnimation ?? animationNames[0];
  const layers =
    clip.modelAnimationLayers ??
    (fallbackAnimation
      ? [
          {
            id: "legacy",
            animation: fallbackAnimation,
            enabled: true,
            weight: 1,
            timeScale: 1,
            offset: 0,
            loop: "repeat" as const,
            additive: false,
          },
        ]
      : []);
  const boneNames = asset.boneNames ?? [];
  const [selectedBone, setSelectedBone] = useState(boneNames[0] ?? "");
  const activeBone = boneNames.includes(selectedBone) ? selectedBone : (boneNames[0] ?? "");
  useEffect(() => {
    if (activeBone !== selectedBone) setSelectedBone(activeBone);
  }, [activeBone, selectedBone]);
  const poses = clip.modelBonePoses ?? {};
  const pose = activeBone
    ? (poses[activeBone] ?? {
        position: [0, 0, 0] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      })
    : undefined;
  const updateLayers = (next: typeof layers) => controller.updateClip(clip.id, { modelAnimationLayers: next });
  const updatePoseAxis = (channel: "position" | "rotation" | "scale", axis: 0 | 1 | 2, value: number) => {
    if (!activeBone || !pose) return;
    const nextPose = {
      position: [...pose.position] as [number, number, number],
      rotation: [...pose.rotation] as [number, number, number],
      scale: [...pose.scale] as [number, number, number],
    };
    nextPose[channel][axis] = value;
    controller.updateClip(clip.id, { modelBonePoses: { ...poses, [activeBone]: nextPose } });
  };
  return (
    <>
      <div className="text-decoration-title camera-object-heading">
        <span>{t("アニメーションレイヤー")}</span>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t("アニメーションレイヤーを追加")}
          disabled={!animationNames.length}
          onClick={() =>
            animationNames[0] &&
            updateLayers([
              ...layers,
              {
                id: crypto.randomUUID(),
                animation: animationNames[0],
                enabled: true,
                weight: layers.length ? 0.5 : 1,
                timeScale: 1,
                offset: 0,
                loop: "repeat",
                additive: layers.length > 0,
              },
            ])
          }
        >
          <Plus />
        </Button>
      </div>
      {!layers.length && <small>{t("このモデルにはアニメーションクリップがありません。")}</small>}
      <div className="model-animation-layers">
        {layers.map((layer, index) => (
          <div className="effect-item" key={layer.id}>
            <div className="effect-header">
              <label className="checkbox-field">
                <Checkbox
                  checked={layer.enabled}
                  onChange={(event) =>
                    updateLayers(
                      layers.map((item) => (item.id === layer.id ? { ...item, enabled: event.target.checked } : item)),
                    )
                  }
                />{" "}
                {t("レイヤー {index}", { index: index + 1 })}
              </label>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("レイヤーを削除")}
                onClick={() => updateLayers(layers.filter((item) => item.id !== layer.id))}
              >
                <Trash2 />
              </Button>
            </div>
            <label className="select-field">
              <span>{t("アニメーション")}</span>
              <Select
                value={layer.animation}
                onChange={(event) =>
                  updateLayers(
                    layers.map((item) => (item.id === layer.id ? { ...item, animation: event.target.value } : item)),
                  )
                }
              >
                {animationNames.map((name) => (
                  <option value={name} key={name}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
            <div className="field-grid">
              <NumberField
                label="ウェイト"
                value={layer.weight}
                onChange={(weight) =>
                  updateLayers(
                    layers.map((item) =>
                      item.id === layer.id ? { ...item, weight: Math.max(0, Math.min(1, weight)) } : item,
                    ),
                  )
                }
              />
              <NumberField
                label="速度"
                value={layer.timeScale}
                onChange={(timeScale) =>
                  updateLayers(layers.map((item) => (item.id === layer.id ? { ...item, timeScale } : item)))
                }
              />
            </div>
            <div className="field-grid">
              <NumberField
                label="オフセット"
                value={layer.offset}
                suffix="s"
                onChange={(offset) =>
                  updateLayers(layers.map((item) => (item.id === layer.id ? { ...item, offset } : item)))
                }
              />
              <label className="select-field">
                <span>{t("ループ")}</span>
                <Select
                  value={layer.loop}
                  onChange={(event) =>
                    updateLayers(
                      layers.map((item) =>
                        item.id === layer.id ? { ...item, loop: event.target.value as typeof layer.loop } : item,
                      ),
                    )
                  }
                >
                  <option value="once">Once</option>
                  <option value="repeat">Repeat</option>
                  <option value="pingpong">Ping-pong</option>
                </Select>
              </label>
            </div>
            <label className="checkbox-field">
              <Checkbox
                checked={layer.additive}
                onChange={(event) =>
                  updateLayers(
                    layers.map((item) => (item.id === layer.id ? { ...item, additive: event.target.checked } : item)),
                  )
                }
              />{" "}
              {t("加算ブレンド")}
            </label>
          </div>
        ))}
      </div>
      <div className="text-decoration-title">{t("リグ姿勢")}</div>
      {boneNames.length ? (
        <>
          <label className="select-field">
            <span>{t("ボーン")}</span>
            <Select value={activeBone} onChange={(event) => setSelectedBone(event.target.value)}>
              {boneNames.map((name) => (
                <option value={name} key={name}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
          {pose && (
            <div className="rig-pose-editor">
              <small>{t("位置オフセット")}</small>
              <div className="field-grid transform-position-grid">
                {([0, 1, 2] as const).map((axis) => (
                  <NumberField
                    key={axis}
                    label={["X", "Y", "Z"][axis]}
                    value={pose.position[axis]}
                    onChange={(value) => updatePoseAxis("position", axis, value)}
                  />
                ))}
              </div>
              <small>{t("回転オフセット")}</small>
              <div className="field-grid transform-position-grid">
                {([0, 1, 2] as const).map((axis) => (
                  <NumberField
                    key={axis}
                    label={["X", "Y", "Z"][axis]}
                    suffix="°"
                    value={pose.rotation[axis]}
                    onChange={(value) => updatePoseAxis("rotation", axis, value)}
                  />
                ))}
              </div>
              <small>{t("スケール倍率")}</small>
              <div className="field-grid transform-position-grid">
                {([0, 1, 2] as const).map((axis) => (
                  <NumberField
                    key={axis}
                    label={["X", "Y", "Z"][axis]}
                    value={pose.scale[axis]}
                    onChange={(value) => updatePoseAxis("scale", axis, Math.max(0.001, value))}
                  />
                ))}
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  const next = { ...poses };
                  delete next[activeBone];
                  controller.updateClip(clip.id, { modelBonePoses: next });
                }}
              >
                {t("姿勢をリセット")}
              </Button>
            </div>
          )}
        </>
      ) : (
        <small>{t("編集可能なボーンはありません。")}</small>
      )}
    </>
  );
}
