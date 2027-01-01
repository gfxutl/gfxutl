import { Disclosure } from "./ui/disclosure";
import { Tab, TabList } from "@fluentui/react-components";
import { Checkbox, Input, Select, Textarea } from "./ui/fields";
import {
  Add16Regular as Plus,
  ArrowDown16Regular as ArrowDown,
  ArrowHookDownRight16Regular,
  ArrowUp16Regular as ArrowUp,
  Camera16Regular as Camera,
  ChevronDown16Regular as ChevronDown,
  ChevronRight16Regular as ChevronRight,
  Delete16Regular as Trash2,
  Eye16Regular as Eye,
  EyeOff16Regular as EyeOff,
  Options16Regular as SlidersHorizontal,
} from "@fluentui/react-icons";
import { useEffect, useRef, useState } from "react";
import {
  MAX_TEXT_LETTER_SPACING,
  MIN_TEXT_LETTER_SPACING,
  clampTextLetterSpacing,
  shallowEqual,
  textKeyframePropertyOptions,
  useEditor,
} from "../core/interface";
import type {
  ClipEffect,
  ClipEffectKind,
  ClipMask,
  ClipPropertyAction,
  ClipPropertyActionKind,
  ColorGradingSpec,
  KeyframeProperty,
  MaterialKind,
  MediaAsset,
  SceneKeyframe,
  SceneSettings,
  TimelineClip,
} from "../core/interface";
import {
  defaultThreeGeometry,
  THREE_GEOMETRY_CATALOG,
  type ThreeGeometryKind,
} from "../core/protocol/three-geometry-catalog";
import {
  applicableClipActionKinds,
  CLIP_ACTION_LABELS,
  resolveClipPropertyActions,
  resolveColorGrading,
} from "../core/interface/clip-actions";
import { COMPOSITION_SIZE_PRESETS } from "../core/interface/composition-size";
import { Button } from "./ui/button";
import { Slider } from "./ui/slider";
import { ColorPickerField } from "./ui/color-picker-field";
import { FontPicker } from "./font-picker";
import { Text2DFormatting } from "./text2d-formatting";
import { useI18n } from "../core/i18n";

const GEOMETRY_OPTIONS = THREE_GEOMETRY_CATALOG;
const THREE_RAD_TO_DEG = 180 / Math.PI;
const BASE_KEYFRAME_PROPERTIES: Array<[KeyframeProperty, string]> = [
  ["positionX", "位置 X"],
  ["positionY", "位置 Y"],
  ["positionZ", "位置 Z"],
  ["scale", "スケール"],
  ["scaleX", "横幅"],
  ["scaleY", "高さ"],
  ["rotation", "回転 Z"],
  ["rotationX", "回転 X"],
  ["rotationY", "回転 Y"],
  ["opacity", "不透明度"],
];

function translateCompositeLabel(label: string, t: (key: string) => string) {
  const direct = t(label);
  if (direct !== label) return direct;
  return label
    .split(" · ")
    .map((part) => {
      const axis = part.match(/^(.*) ([XYZ])$/);
      return axis ? `${t(axis[1])} ${axis[2]}` : t(part);
    })
    .join(" · ");
}

function keyframeProperties(clip: TimelineClip): Array<[KeyframeProperty, string]> {
  const properties = [...BASE_KEYFRAME_PROPERTIES];
  if (clip.kind === "video")
    properties.push(
      ["cropLeft", "クロップ 左"],
      ["cropRight", "クロップ 右"],
      ["cropTop", "クロップ 上"],
      ["cropBottom", "クロップ 下"],
    );
  if (clip.kind === "video" || clip.kind === "audio")
    properties.push(["volume", "音量"], ["pan", "パン"], ["speed", "速度"]);
  if (clip.kind === "video" && resolveClipPropertyActions(clip).some((action) => action.kind === "colorGrading")) {
    const labels: Array<[Exclude<keyof ColorGradingSpec, "enabled">, string]> = [
      ["exposure", "カラー · 露出"],
      ["temperature", "カラー · 色温度"],
      ["tint", "カラー · 色かぶり"],
      ["contrast", "カラー · コントラスト"],
      ["highlights", "カラー · ハイライト"],
      ["shadows", "カラー · シャドウ"],
      ["whites", "カラー · 白レベル"],
      ["blacks", "カラー · 黒レベル"],
      ["saturation", "カラー · 彩度"],
      ["vibrance", "カラー · 自然な彩度"],
      ["hue", "カラー · 色相"],
      ["fade", "カラー · フェード"],
      ["liftRed", "Lift · R"],
      ["liftGreen", "Lift · G"],
      ["liftBlue", "Lift · B"],
      ["gammaRed", "Gamma · R"],
      ["gammaGreen", "Gamma · G"],
      ["gammaBlue", "Gamma · B"],
      ["gainRed", "Gain · R"],
      ["gainGreen", "Gain · G"],
      ["gainBlue", "Gain · B"],
    ];
    for (const [key, label] of labels) properties.push([`colorGrading.${key}`, label]);
  }
  if (clip.kind === "title") {
    properties.push(...textKeyframePropertyOptions(clip.textMode));
  }
  if (clip.kind === "object") {
    properties.push(["instanceCount", "インスタンス数"], ["instanceSpacing", "インスタンス間隔"]);
    for (const [key, label] of [
      ["color", "材質 色"],
      ["emissive", "材質 発光色"],
      ["emissiveIntensity", "材質 発光強度"],
      ["roughness", "材質 粗さ"],
      ["metalness", "材質 金属度"],
      ["clearcoat", "材質 クリアコート"],
      ["transmission", "材質 透過"],
      ["ior", "材質 IOR"],
    ] as const)
      properties.push([`material.${key}`, label]);
  }
  if (clip.particleSystem)
    for (const [key, label] of [
      ["count", "粒子数"],
      ["size", "粒子サイズ"],
      ["spread", "粒子の広がり"],
      ["speed", "粒子速度"],
      ["color", "粒子色"],
    ] as const)
      properties.push([`particleSystem.${key}`, label]);
  for (const layer of clip.modelAnimationLayers ?? []) {
    properties.push(
      [`animation.${layer.id}.weight`, `${layer.animation} · ウェイト`],
      [`animation.${layer.id}.timeScale`, `${layer.animation} · 速度`],
      [`animation.${layer.id}.offset`, `${layer.animation} · オフセット`],
    );
  }
  for (const [path] of Object.entries(clip.modelBonePoses ?? {})) {
    for (const channel of ["position", "rotation", "scale"] as const)
      for (const axis of [0, 1, 2] as const) {
        properties.push([
          `bone.${encodeURIComponent(path)}.${channel}.${axis}`,
          `${path} · ${channel} ${["X", "Y", "Z"][axis]}`,
        ]);
      }
  }
  for (const mask of clip.masks ?? [])
    for (const [key, label] of [
      ["x", "X"],
      ["y", "Y"],
      ["width", "幅"],
      ["height", "高さ"],
      ["feather", "ぼかし"],
      ["opacity", "不透明度"],
      ["rotation", "回転"],
      ["roundness", "角丸"],
    ] as const)
      properties.push([`mask.${mask.id}.${key}`, `${mask.name} · ${label}`]);
  for (const effect of clip.effects ?? [])
    for (const key of Object.keys(effect.params))
      properties.push([`effect.${effect.id}.${key}`, `${effect.name} · ${key}`]);
  return properties;
}

function keyframeValue(clip: TimelineClip, property: KeyframeProperty) {
  if (property.startsWith("colorGrading."))
    return Number(resolveColorGrading(clip.colorGrading)[property.slice(13) as keyof ColorGradingSpec] ?? 0);
  if (property.startsWith("material."))
    return Number((clip.material as unknown as Record<string, unknown> | undefined)?.[property.slice(9)] ?? 0);
  if (property.startsWith("particleSystem."))
    return Number((clip.particleSystem as unknown as Record<string, unknown> | undefined)?.[property.slice(15)] ?? 0);
  if (property.startsWith("animation.")) {
    const [, layerId, key] = property.split(".");
    return Number(
      (
        clip.modelAnimationLayers?.find((layer) => layer.id === layerId) as unknown as
          Record<string, unknown> | undefined
      )?.[key] ?? 0,
    );
  }
  if (property.startsWith("bone.")) {
    const [, encodedPath, channel, axis] = property.split(".");
    const pose = encodedPath ? clip.modelBonePoses?.[decodeURIComponent(encodedPath)] : undefined;
    return Number(pose?.[channel as "position" | "rotation" | "scale"]?.[Number(axis)] ?? 0);
  }
  if (property.startsWith("effect.")) {
    const [, id, key] = property.split(".");
    return Number(clip.effects?.find((effect) => effect.id === id)?.params[key] ?? 0);
  }
  if (property.startsWith("mask.")) {
    const [, id, key] = property.split(".");
    return Number(clip.masks?.find((mask) => mask.id === id)?.[key as keyof ClipMask] ?? 0);
  }
  const defaults: Record<string, number> = {
    positionX: 0,
    positionY: 0,
    positionZ: 0,
    scale: 100,
    scaleX: 100,
    scaleY: 100,
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    opacity: 100,
    volume: 0,
    pan: 0,
    speed: 100,
    fontSize: 1.2,
    letterSpacing: 0,
    textDepth: 0.12,
    textOutlineWidth: 0.02,
    instanceCount: 1,
    instanceSpacing: 2.5,
  };
  return Number((clip as unknown as Record<string, unknown>)[property] ?? defaults[property] ?? 0);
}

function isVisualClip(clip: TimelineClip) {
  return clip.kind === "video" || clip.kind === "title" || clip.kind === "object" || clip.kind === "filter";
}

function ShapePathEditor({
  points,
  onChange,
}: {
  points: Array<[number, number]>;
  onChange: (points: Array<[number, number]>) => void;
}) {
  const { t } = useI18n();
  const serialize = (value: Array<[number, number]>) => value.map(([x, y]) => `${x}, ${y}`).join("\n");
  const [draft, setDraft] = useState(() => serialize(points));
  useEffect(() => setDraft(serialize(points)), [points]);
  const commit = (value: string) => {
    setDraft(value);
    const parsed = value
      .split(/\n|;/)
      .map((line) => line.split(",").map(Number))
      .filter((pair) => pair.length === 2 && pair.every(Number.isFinite)) as Array<[number, number]>;
    if (parsed.length >= 3) onChange(parsed);
  };
  const preset = (kind: "rectangle" | "ellipse" | "star") => {
    const next: Array<[number, number]> =
      kind === "rectangle"
        ? [
            [-1.5, -1],
            [1.5, -1],
            [1.5, 1],
            [-1.5, 1],
          ]
        : kind === "ellipse"
          ? Array.from({ length: 32 }, (_, index) => {
              const angle = (index / 32) * Math.PI * 2;
              return [Math.cos(angle) * 1.5, Math.sin(angle)] as [number, number];
            })
          : Array.from({ length: 10 }, (_, index) => {
              const angle = (index / 10) * Math.PI * 2 - Math.PI / 2;
              const radius = index % 2 ? 0.65 : 1.5;
              return [Math.cos(angle) * radius, Math.sin(angle) * radius] as [number, number];
            });
    setDraft(serialize(next));
    onChange(next);
  };
  return (
    <div className="shape-path-editor">
      <div className="text-decoration-title">
        {t("パス")} <small>{points.length} points</small>
      </div>
      <div className="shape-presets">
        <Button variant="ghost" onClick={() => preset("rectangle")}>
          {t("矩形")}
        </Button>
        <Button variant="ghost" onClick={() => preset("ellipse")}>
          {t("楕円")}
        </Button>
        <Button variant="ghost" onClick={() => preset("star")}>
          {t("星")}
        </Button>
      </div>
      <Textarea
        aria-label={t("シェイプパス")}
        value={draft}
        onChange={(event) => commit(event.target.value)}
        spellCheck={false}
      />
      <small>{t("1行に X, Y。3点以上で閉じたパスになります。")}</small>
    </div>
  );
}

function NumberField({
  label,
  value,
  suffix = "",
  minimum,
  maximum,
  step,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  suffix?: string;
  minimum?: number;
  maximum?: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="number-field">
      <span>{t(label)}</span>
      <Input
        type="number"
        value={value}
        min={minimum}
        max={maximum}
        step={step}
        disabled={disabled}
        contentAfter={suffix ? <small>{suffix}</small> : undefined}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function TextureField({
  label,
  assets,
  value,
  onChange,
}: {
  label: string;
  assets: MediaAsset[];
  value?: string;
  onChange: (value?: string) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="select-field">
      <span>{t(label)}</span>
      <Select value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)}>
        <option value="">{t("なし")}</option>
        {assets
          .filter((asset) => asset.kind === "image")
          .map((asset) => (
            <option value={asset.id} key={asset.id}>
              {asset.name}
            </option>
          ))}
      </Select>
    </label>
  );
}

function ModelAnimationRigEditor({ clip, asset }: { clip: TimelineClip; asset: MediaAsset }) {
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

function sceneKeyframeProperties(scene: SceneSettings) {
  const properties: Array<{ property: string; label: string; value: number }> = [
    { property: "camera.position.0", label: "カメラ位置 X", value: scene.camera.position[0] },
    { property: "camera.position.1", label: "カメラ位置 Y", value: scene.camera.position[1] },
    { property: "camera.position.2", label: "カメラ位置 Z", value: scene.camera.position[2] },
    { property: "camera.target.0", label: "注視点 X", value: scene.camera.target[0] },
    { property: "camera.target.1", label: "注視点 Y", value: scene.camera.target[1] },
    { property: "camera.target.2", label: "注視点 Z", value: scene.camera.target[2] },
    { property: "camera.fov", label: "カメラ画角", value: scene.camera.fov },
    { property: "camera.zoom", label: "カメラズーム", value: scene.camera.zoom },
    { property: "camera.orthographicHeight", label: "平行投影の高さ", value: scene.camera.orthographicHeight },
    { property: "camera.near", label: "カメラ Near", value: scene.camera.near },
    { property: "camera.far", label: "カメラ Far", value: scene.camera.far },
    { property: "renderer.exposure", label: "露出", value: scene.renderer.exposure },
    { property: "renderer.bloomStrength", label: "Bloom 強度", value: scene.renderer.bloomStrength },
    { property: "renderer.bloomRadius", label: "Bloom 半径", value: scene.renderer.bloomRadius },
    { property: "renderer.bloomThreshold", label: "Bloom しきい値", value: scene.renderer.bloomThreshold },
    { property: "renderer.gtaoRadius", label: "GTAO 半径", value: scene.renderer.gtaoRadius ?? 0.25 },
    { property: "renderer.gtaoThickness", label: "GTAO 厚み", value: scene.renderer.gtaoThickness ?? 1 },
    { property: "renderer.gtaoScale", label: "GTAO 強度", value: scene.renderer.gtaoScale ?? 1 },
    {
      property: "renderer.depthOfFieldFocusDistance",
      label: "DOF 焦点距離",
      value: scene.renderer.depthOfFieldFocusDistance ?? 10,
    },
    {
      property: "renderer.depthOfFieldFocalLength",
      label: "DOF 焦点幅",
      value: scene.renderer.depthOfFieldFocalLength ?? 1,
    },
    {
      property: "renderer.depthOfFieldBokehScale",
      label: "DOF ボケ",
      value: scene.renderer.depthOfFieldBokehScale ?? 1,
    },
    { property: "background.environmentIntensity", label: "環境強度", value: scene.background.environmentIntensity },
    { property: "background.environmentRotation", label: "環境回転", value: scene.background.environmentRotation },
    { property: "background.backgroundBlurriness", label: "背景ぼかし", value: scene.background.backgroundBlurriness },
    { property: "background.fogNear", label: "Fog Near", value: scene.background.fogNear },
    { property: "background.fogFar", label: "Fog Far", value: scene.background.fogFar },
  ];
  for (const light of scene.lights) {
    const prefix = `${light.kind} ${light.id.slice(0, 6)}`;
    properties.push({ property: `light:${light.id}:intensity`, label: `${prefix} · 強度`, value: light.intensity });
    for (const axis of [0, 1, 2] as const)
      properties.push({
        property: `light:${light.id}:position:${axis}`,
        label: `${prefix} · 位置 ${["X", "Y", "Z"][axis]}`,
        value: light.position[axis],
      });
    if (light.target)
      for (const axis of [0, 1, 2] as const)
        properties.push({
          property: `light:${light.id}:target:${axis}`,
          label: `${prefix} · 注視点 ${["X", "Y", "Z"][axis]}`,
          value: light.target[axis],
        });
    for (const [field, label, fallback] of [
      ["distance", "距離", 0],
      ["decay", "減衰", 2],
      ["angle", "角度", Math.PI / 3],
      ["penumbra", "半影", 0],
      ["width", "幅", 4],
      ["height", "高さ", 4],
    ] as const) {
      if (light[field] !== undefined)
        properties.push({
          property: `light:${light.id}:${field}`,
          label: `${prefix} · ${label}`,
          value: light[field] ?? fallback,
        });
    }
  }
  return properties;
}

function SceneKeyframeEditor({ scene, currentTime, fps }: { scene: SceneSettings; currentTime: number; fps: number }) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const properties = sceneKeyframeProperties(scene);
  const [property, setProperty] = useState("camera.position.0");
  const selected = properties.find((item) => item.property === property) ?? properties[0];
  const labels = new Map(properties.map((item) => [item.property, item.label]));
  const keys = scene.keyframes ?? [];
  return (
    <Disclosure
      className="scene-keyframes"
      title={
        <>
          {t("シーンアニメーション")} <small>{keys.length} KEYS</small>
        </>
      }
    >
      <div className="scene-keyframe-body">
        <div className="keyframe-add-row">
          <Select
            aria-label={t("シーンキーフレームのプロパティ")}
            value={selected.property}
            onChange={(event) => setProperty(event.target.value)}
          >
            {properties.map((item) => (
              <option key={item.property} value={item.property}>
                {translateCompositeLabel(item.label, t)}
              </option>
            ))}
          </Select>
          <Button size="sm" onClick={() => controller.addSceneKeyframe(selected.property, selected.value)}>
            <Plus /> {t("現在値")}
          </Button>
        </div>
        <small>
          {t("{time}s（{frame}f）に記録", { time: currentTime.toFixed(3), frame: Math.round(currentTime * fps) })}
        </small>
        {keys.length === 0 && <div className="effect-empty">{t("カメラ・ライト・環境を時間変化させます")}</div>}
        <div className="scene-keyframe-list">
          {keys.map((keyframe) => (
            <div className="scene-keyframe-row" key={keyframe.id}>
              <strong title={keyframe.property}>
                {translateCompositeLabel(labels.get(keyframe.property) ?? keyframe.property, t)}
              </strong>
              <NumberField
                label="時刻"
                value={keyframe.time}
                suffix="s"
                onChange={(time) => controller.updateSceneKeyframe(keyframe.id, { time: Math.max(0, time) })}
              />
              <NumberField
                label="値"
                value={keyframe.value}
                onChange={(value) => controller.updateSceneKeyframe(keyframe.id, { value })}
              />
              <label className="select-field">
                <span>{t("補間")}</span>
                <Select
                  value={keyframe.interpolation}
                  onChange={(event) =>
                    controller.updateSceneKeyframe(keyframe.id, {
                      interpolation: event.target.value as typeof keyframe.interpolation,
                    })
                  }
                >
                  <option value="step">Step</option>
                  <option value="linear">Linear</option>
                  <option value="smooth">Smooth</option>
                  <option value="bezier">Bezier</option>
                </Select>
              </label>
              {keyframe.interpolation === "bezier" && (
                <BezierEditor
                  easing={keyframe.easing}
                  onChange={(easing) => controller.updateSceneKeyframe(keyframe.id, { easing })}
                />
              )}
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("シーンキーフレームを削除")}
                onClick={() => controller.removeSceneKeyframe(keyframe.id)}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      </div>
    </Disclosure>
  );
}

function CameraKeyframeInspector({
  keyframes,
  duration,
  cameraName,
}: {
  keyframes: SceneKeyframe[];
  duration: number;
  cameraName: string;
}) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const ids = keyframes.map((keyframe) => keyframe.id);
  const byProperty = new Map(keyframes.map((keyframe) => [keyframe.property, keyframe]));
  const time = keyframes.reduce((sum, keyframe) => sum + keyframe.time, 0) / Math.max(1, keyframes.length);
  const interpolations = new Set(keyframes.map((keyframe) => keyframe.interpolation));
  const interpolation = interpolations.size === 1 ? keyframes[0].interpolation : "mixed";
  const updateValue = (property: string, value: number) => {
    const keyframe = byProperty.get(property);
    if (keyframe) controller.updateSceneKeyframe(keyframe.id, { value });
  };
  const vectorFields = (fields: ReadonlyArray<readonly [string, string]>) =>
    fields.map(([property, label]) => {
      const keyframe = byProperty.get(property);
      return keyframe ? (
        <NumberField
          key={keyframe.id}
          label={label}
          value={keyframe.value}
          onChange={(value) => updateValue(property, value)}
        />
      ) : null;
    });
  const positionFields = [
    ["camera.position.0", "X"],
    ["camera.position.1", "Y"],
    ["camera.position.2", "Z"],
  ] as const;
  const targetFields = [
    ["camera.target.0", "X"],
    ["camera.target.1", "Y"],
    ["camera.target.2", "Z"],
  ] as const;
  const lensFields: Array<[string, string, string]> = [
    ["camera.fov", "画角", "°"],
    ["camera.zoom", "ズーム", ""],
    ["camera.orthographicHeight", "平行投影の高さ", ""],
    ["camera.near", "Near", ""],
    ["camera.far", "Far", ""],
  ];
  return (
    <div className="inspector-section camera-keyframe-inspector">
      <div className="section-title">
        <span>{t("カメラキーフレーム")}</span>
        <small>{keyframes.length} KEYS</small>
      </div>
      <div className="section-body">
        <div className="camera-keyframe-summary">
          <Camera />
          <div>
            <strong>{cameraName}</strong>
            <small>{t("{count}個のカメラプロパティ", { count: keyframes.length })}</small>
          </div>
        </div>
        <NumberField
          label="時刻"
          value={time}
          suffix="s"
          onChange={(value) => controller.moveCameraKeyframes(ids, Math.max(0, Math.min(duration, value)))}
        />
        <label className="select-field">
          <span>{t("補間")}</span>
          <Select
            value={interpolation}
            onChange={(event) =>
              controller.updateCameraKeyframes(ids, {
                interpolation: event.target.value as SceneKeyframe["interpolation"],
                ...(event.target.value === "bezier"
                  ? { easing: keyframes[0].easing ?? { x1: 0.33, y1: 0, x2: 0.67, y2: 1 } }
                  : {}),
              })
            }
          >
            {interpolation === "mixed" && (
              <option value="mixed" disabled>
                {t("混在")}
              </option>
            )}
            <option value="step">Step</option>
            <option value="linear">Linear</option>
            <option value="smooth">Smooth</option>
            <option value="bezier">Bezier</option>
          </Select>
        </label>
        {interpolation === "bezier" && (
          <BezierEditor
            easing={keyframes[0].easing}
            onChange={(easing) => controller.updateCameraKeyframes(ids, { easing })}
          />
        )}
        {[...byProperty.keys()].some((property) => property.startsWith("camera.position.")) && (
          <>
            <div className="text-decoration-title">{t("カメラ位置")}</div>
            <div className="field-grid transform-position-grid">{vectorFields(positionFields)}</div>
          </>
        )}
        {[...byProperty.keys()].some((property) => property.startsWith("camera.target.")) && (
          <>
            <div className="text-decoration-title">{t("注視点")}</div>
            <div className="field-grid transform-position-grid">{vectorFields(targetFields)}</div>
          </>
        )}
        {lensFields.some(([property]) => byProperty.has(property)) && (
          <>
            <div className="text-decoration-title">{t("レンズ")}</div>
            <div className="field-grid">
              {lensFields.map(([property, label, suffix]) => {
                const keyframe = byProperty.get(property);
                return keyframe ? (
                  <NumberField
                    key={property}
                    label={label}
                    value={keyframe.value}
                    suffix={suffix}
                    onChange={(value) => updateValue(property, value)}
                  />
                ) : null;
              })}
            </div>
          </>
        )}
        <Button
          className="camera-keyframe-delete"
          variant="destructive"
          size="sm"
          onClick={() => controller.removeCameraKeyframes(ids)}
        >
          <Trash2 /> {t("選択したカメラキーフレームを削除")}
        </Button>
      </div>
    </div>
  );
}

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
                    if (Number.isFinite(width) && Number.isFinite(height))
                      controller.updateBackgroundSize(width, height);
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
                        {(background.scene.cameras ?? [background.scene.camera]).find(
                          (camera) => camera.id === cut.cameraId,
                        )?.name ?? t("不明なカメラ")}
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
                            lights: background.scene.lights.map((item) =>
                              item.id === light.id ? { ...item, decay } : item,
                            ),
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
                            lights: background.scene.lights.map((item) =>
                              item.id === light.id ? { ...item, width } : item,
                            ),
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
            {selected.kind === "object" &&
              asset?.kind !== "model" &&
              asset?.codec !== "SVG" &&
              !selected.particleSystem && (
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
                            onChange={(ior) =>
                              controller.updateClip(selected.id, { material: { ...selected.material, ior } })
                            }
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
                        onChange={(event) =>
                          controller.updateClip(selected.id, { receiveShadow: event.target.checked })
                        }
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
        )}
      </div>
    </section>
  );
}

function ClipPropertyActionStack({ clip, allClips }: { clip: TimelineClip; allClips: TimelineClip[] }) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const actions = resolveClipPropertyActions(clip);
  const activeKinds = new Set(actions.map((action) => action.kind));
  const available = applicableClipActionKinds(clip).filter((kind) => !activeKinds.has(kind));
  const [requestedKind, setRequestedKind] = useState<ClipPropertyActionKind>(available[0] ?? "transform");
  const addKind = available.includes(requestedKind) ? requestedKind : available[0];
  return (
    <div className="property-action-stack">
      <div className="property-action-stack-heading">
        <div>
          <strong>{t("作用スタック")}</strong>
        </div>
        <span>{actions.length}</span>
      </div>
      <div className="property-action-list">
        {actions.length === 0 && (
          <div className="property-action-empty">{t("作用はありません。素のオブジェクトがそのまま表示されます。")}</div>
        )}
        {actions.map((action, index) => (
          <PropertyActionCard
            key={action.id}
            action={action}
            index={index}
            count={actions.length}
            onMove={(direction) => controller.moveClipPropertyAction(clip.id, action.id, direction)}
            onRemove={() => controller.removeClipPropertyAction(clip.id, action.id)}
          >
            <ClipPropertyActionBody action={action} clip={clip} allClips={allClips} />
          </PropertyActionCard>
        ))}
      </div>
      <div className="property-action-add">
        <Select
          aria-label={t("追加する作用")}
          disabled={!addKind}
          value={addKind ?? ""}
          onChange={(event) => setRequestedKind(event.target.value as ClipPropertyActionKind)}
        >
          {available.length === 0 ? (
            <option value="">{t("追加できる作用はありません")}</option>
          ) : (
            available.map((kind) => (
              <option value={kind} key={kind}>
                {t(CLIP_ACTION_LABELS[kind])}
              </option>
            ))
          )}
        </Select>
        <Button
          size="sm"
          disabled={!addKind}
          onClick={() => addKind && controller.addClipPropertyAction(clip.id, addKind)}
        >
          <Plus />
          {t("作用を追加")}
        </Button>
      </div>
    </div>
  );
}

function PropertyActionCard({
  action,
  index,
  count,
  onMove,
  onRemove,
  children,
}: {
  action: ClipPropertyAction;
  index: number;
  count: number;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const { t } = useI18n();
  const label = t(CLIP_ACTION_LABELS[action.kind]);
  return (
    <div className={`property-action-card ${open ? "" : "compact"}`} data-action-kind={action.kind}>
      <div className="property-action-card-header">
        <Button
          variant="ghost"
          className="property-action-toggle"
          aria-label={`${label}: ${t(open ? "折りたたむ" : "展開する")}`}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronDown /> : <ChevronRight />}
        </Button>
        <span className="property-action-order">{String(index + 1).padStart(2, "0")}</span>
        <strong>{label}</strong>
        <Button variant="ghost" aria-label={`${label}: ${t("上へ")}`} disabled={index === 0} onClick={() => onMove(-1)}>
          <ArrowUp />
        </Button>
        <Button
          variant="ghost"
          aria-label={`${label}: ${t("下へ")}`}
          disabled={index === count - 1}
          onClick={() => onMove(1)}
        >
          <ArrowDown />
        </Button>
        <Button
          variant="ghost"
          className="property-action-remove"
          aria-label={`${label}: ${t("作用を削除")}`}
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      </div>
      {open && <div className="property-action-body">{children}</div>}
    </div>
  );
}

function ClipPropertyActionBody({
  action,
  clip,
  allClips,
}: {
  action: ClipPropertyAction;
  clip: TimelineClip;
  allClips: TimelineClip[];
}) {
  const { state: assets, controller } = useEditor((state) => state.assets);
  const { t } = useI18n();
  const [keyframeProperty, setKeyframeProperty] = useState<KeyframeProperty>("positionX");
  const animatedProperties = keyframeProperties(clip);
  const activeKeyframeProperty = animatedProperties.some(([property]) => property === keyframeProperty)
    ? keyframeProperty
    : animatedProperties[0]?.[0];
  switch (action.kind) {
    case "transform":
      return (
        <>
          <div className="field-grid transform-position-grid">
            <NumberField
              label="位置 X"
              value={clip.positionX ?? 0}
              onChange={(positionX) => controller.updateClip(clip.id, { positionX })}
            />
            <NumberField
              label="Y"
              value={clip.positionY ?? 0}
              onChange={(positionY) => controller.updateClip(clip.id, { positionY })}
            />
            <NumberField
              label="位置 Z"
              value={clip.positionZ ?? 0}
              onChange={(positionZ) => controller.updateClip(clip.id, { positionZ })}
            />
          </div>
          <div className="field-grid">
            <NumberField
              label="スケール"
              value={clip.scale ?? 100}
              suffix="%"
              onChange={(scale) => controller.updateClip(clip.id, { scale })}
            />
            <NumberField
              label="回転"
              value={clip.rotation ?? 0}
              suffix="°"
              onChange={(rotation) => controller.updateClip(clip.id, { rotation })}
            />
          </div>
          {clip.kind === "object" && (
            <div className="field-grid">
              <NumberField
                label="回転 X"
                value={clip.rotationX ?? 0}
                suffix="°"
                onChange={(rotationX) => controller.updateClip(clip.id, { rotationX })}
              />
              <NumberField
                label="回転 Y"
                value={clip.rotationY ?? 0}
                suffix="°"
                onChange={(rotationY) => controller.updateClip(clip.id, { rotationY })}
              />
            </div>
          )}
          <div className="field-grid">
            <NumberField
              label="横幅"
              value={clip.scaleX ?? 100}
              suffix="%"
              onChange={(scaleX) => controller.updateClip(clip.id, { scaleX: Math.max(1, scaleX) })}
            />
            <NumberField
              label="高さ"
              value={clip.scaleY ?? 100}
              suffix="%"
              onChange={(scaleY) => controller.updateClip(clip.id, { scaleY: Math.max(1, scaleY) })}
            />
          </div>
          <label className="range-field">
            <span>{t("不透明度")}</span>
            <Slider
              value={clip.opacity ?? 100}
              min={0}
              max={100}
              onChange={(event) => controller.updateClip(clip.id, { opacity: Number(event.target.value) })}
            />
            <output>{clip.opacity ?? 100}%</output>
          </label>
          <div className="field-grid">
            <NumberField
              label="フェードイン"
              value={clip.transitionIn ?? 0}
              suffix="s"
              onChange={(transitionIn) =>
                controller.updateClip(clip.id, { transitionIn: Math.max(0, Math.min(clip.duration, transitionIn)) })
              }
            />
            <NumberField
              label="フェードアウト"
              value={clip.transitionOut ?? 0}
              suffix="s"
              onChange={(transitionOut) =>
                controller.updateClip(clip.id, { transitionOut: Math.max(0, Math.min(clip.duration, transitionOut)) })
              }
            />
          </div>
        </>
      );
    case "sceneGraph":
      return (
        <>
          <label className="select-field">
            <span>{t("親オブジェクト")}</span>
            <Select
              value={clip.parentId ?? ""}
              onChange={(event) => controller.updateClip(clip.id, { parentId: event.target.value || undefined })}
            >
              <option value="">Scene root</option>
              {allClips
                .filter((item) => item.id !== clip.id && (item.kind === "title" || item.kind === "object"))
                .map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.name}
                  </option>
                ))}
            </Select>
          </label>
          <NumberField
            label="レイヤー"
            value={clip.layer ?? 0}
            onChange={(layer) =>
              controller.updateClip(clip.id, { layer: Math.max(0, Math.min(31, Math.floor(layer))) })
            }
          />
          {!clip.modelAnimationLayers && assets.find((asset) => asset.id === clip.assetId)?.animationNames?.length ? (
            <label className="select-field">
              <span>{t("glTFアニメーション")}</span>
              <Select
                value={clip.modelAnimation ?? assets.find((asset) => asset.id === clip.assetId)?.animationNames?.[0]}
                onChange={(event) => controller.updateClip(clip.id, { modelAnimation: event.target.value })}
              >
                {assets
                  .find((asset) => asset.id === clip.assetId)
                  ?.animationNames?.map((name) => (
                    <option value={name} key={name}>
                      {name}
                    </option>
                  ))}
              </Select>
            </label>
          ) : null}
        </>
      );
    case "keyframes":
      return (
        <>
          <label className="select-field">
            <span>{t("プロパティ")}</span>
            <Select
              disabled={!activeKeyframeProperty}
              value={activeKeyframeProperty ?? ""}
              onChange={(event) => setKeyframeProperty(event.target.value as KeyframeProperty)}
            >
              {animatedProperties.length ? (
                animatedProperties.map(([property, label]) => (
                  <option value={property} key={property}>
                    {translateCompositeLabel(label, t)}
                  </option>
                ))
              ) : (
                <option value="">{t("先に効果を追加してください")}</option>
              )}
            </Select>
          </label>
          <Button
            size="icon"
            aria-label={t("現在位置にキーを追加")}
            disabled={!activeKeyframeProperty}
            onClick={() =>
              activeKeyframeProperty &&
              controller.addKeyframe(
                clip.id,
                activeKeyframeProperty,
                keyframeValue(clip, activeKeyframeProperty),
                "smooth",
              )
            }
          >
            <Plus />
          </Button>
          <div className="keyframe-list">
            {(clip.keyframes ?? []).map((keyframe) => (
              <div className="effect-item" key={keyframe.id}>
                <div className="effect-header">
                  <strong>
                    {keyframe.property
                      ? translateCompositeLabel(
                          animatedProperties.find(([property]) => property === keyframe.property)?.[1] ??
                            keyframe.property,
                          t,
                        )
                      : t("未設定")}
                  </strong>
                  <small>{keyframe.time.toFixed(2)}s</small>
                  <Button variant="ghost" size="icon" onClick={() => controller.removeKeyframe(clip.id, keyframe.id)}>
                    <Trash2 />
                  </Button>
                </div>
                <label className="select-field">
                  <span>{t("プロパティ")}</span>
                  <Select
                    value={keyframe.property}
                    onChange={(event) => {
                      const property = event.target.value as KeyframeProperty | "";
                      controller.updateKeyframe(clip.id, keyframe.id, {
                        property,
                        ...(property ? { value: keyframeValue(clip, property) } : {}),
                      });
                    }}
                  >
                    <option value="">{t("未設定")}</option>
                    {animatedProperties.map(([property, label]) => (
                      <option value={property} key={property}>
                        {translateCompositeLabel(label, t)}
                      </option>
                    ))}
                  </Select>
                </label>
                <div className="field-grid">
                  <NumberField
                    label="時刻"
                    value={keyframe.time}
                    suffix="s"
                    onChange={(time) =>
                      controller.updateKeyframe(clip.id, keyframe.id, {
                        time: Math.max(0, Math.min(clip.duration, time)),
                      })
                    }
                  />
                  <NumberField
                    label="値"
                    value={keyframe.value}
                    suffix={keyframe.property === "letterSpacing" ? "%" : ""}
                    minimum={keyframe.property === "letterSpacing" ? MIN_TEXT_LETTER_SPACING : undefined}
                    maximum={keyframe.property === "letterSpacing" ? MAX_TEXT_LETTER_SPACING : undefined}
                    step={keyframe.property === "letterSpacing" ? 1 : undefined}
                    onChange={(value) =>
                      controller.updateKeyframe(clip.id, keyframe.id, {
                        value: keyframe.property === "letterSpacing" ? clampTextLetterSpacing(value) : value,
                      })
                    }
                  />
                </div>
                <label className="select-field">
                  <span>{t("補間")}</span>
                  <Select
                    value={keyframe.interpolation}
                    onChange={(event) =>
                      controller.updateKeyframe(clip.id, keyframe.id, {
                        interpolation: event.target.value as typeof keyframe.interpolation,
                        ...(event.target.value === "bezier" && !keyframe.easing
                          ? { easing: { x1: 0.33, y1: 0, x2: 0.67, y2: 1 } }
                          : {}),
                      })
                    }
                  >
                    <option value="step">Step</option>
                    <option value="linear">Linear</option>
                    <option value="smooth">Smooth</option>
                    <option value="bezier">Bezier</option>
                  </Select>
                </label>
                {keyframe.interpolation === "bezier" && (
                  <BezierEditor
                    easing={keyframe.easing}
                    onChange={(easing) => controller.updateKeyframe(clip.id, keyframe.id, { easing })}
                  />
                )}
              </div>
            ))}
          </div>
        </>
      );
    case "crop":
      return (
        <div className="field-grid crop-grid">
          <NumberField
            label="左"
            value={clip.cropLeft ?? 0}
            onChange={(cropLeft) => controller.updateClip(clip.id, { cropLeft })}
          />
          <NumberField
            label="右"
            value={clip.cropRight ?? 0}
            onChange={(cropRight) => controller.updateClip(clip.id, { cropRight })}
          />
          <NumberField
            label="上"
            value={clip.cropTop ?? 0}
            onChange={(cropTop) => controller.updateClip(clip.id, { cropTop })}
          />
          <NumberField
            label="下"
            value={clip.cropBottom ?? 0}
            onChange={(cropBottom) => controller.updateClip(clip.id, { cropBottom })}
          />
        </div>
      );
    case "colorGrading":
      return <ColorGradingEditor clip={clip} />;
    case "effects":
      return <EffectStack clipId={clip.id} effects={clip.effects ?? []} embedded />;
    case "masks":
      return <MaskStack clip={clip} masks={clip.masks ?? []} assets={assets} embedded />;
    case "audio":
      return (
        <>
          <label className="range-field">
            <span>{t("音量")}</span>
            <Slider
              value={clip.volume ?? 0}
              min={-60}
              max={12}
              onChange={(event) => controller.updateClip(clip.id, { volume: Number(event.target.value) })}
            />
            <output>{(clip.volume ?? 0).toFixed(1)} dB</output>
          </label>
          <label className="range-field">
            <span>{t("パン")}</span>
            <Slider
              value={clip.pan ?? 0}
              min={-100}
              max={100}
              onChange={(event) => controller.updateClip(clip.id, { pan: Number(event.target.value) })}
            />
            <output>{clip.pan ? `${clip.pan > 0 ? "R" : "L"} ${Math.abs(clip.pan)}` : t("中央")}</output>
          </label>
        </>
      );
    case "speed":
      return (
        <div className="speed-row">
          <div>
            <Input
              type="number"
              aria-label={t("速度")}
              value={clip.speed ?? 100}
              min={1}
              max={1000}
              onChange={(event) => controller.updateClip(clip.id, { speed: Number(event.target.value) })}
            />
            <span>%</span>
          </div>
          <label>
            <Checkbox
              checked={clip.ripple ?? true}
              onChange={(event) => controller.updateClip(clip.id, { ripple: event.target.checked })}
            />{" "}
            {t("リップル")}
          </label>
        </div>
      );
  }
}

type ColorGradingNumberKey = Exclude<keyof ColorGradingSpec, "enabled">;

const COLOR_GRADING_PRESETS: Record<string, Partial<ColorGradingSpec>> = {
  neutral: {},
  warm: { temperature: 24, tint: 5, contrast: 8, vibrance: 12, highlights: -8 },
  cool: { temperature: -24, tint: -3, contrast: 10, saturation: -4, shadows: 8 },
  cinema: {
    contrast: 18,
    highlights: -20,
    shadows: 14,
    blacks: -10,
    saturation: -8,
    vibrance: 18,
    fade: 7,
    liftBlue: 5,
    gainRed: 7,
  },
  faded: { contrast: -12, highlights: -14, shadows: 24, blacks: 18, saturation: -18, fade: 28 },
};

function ColorGradingEditor({ clip }: { clip: TimelineClip }) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const grading = resolveColorGrading(clip.colorGrading);
  const update = (patch: Partial<ColorGradingSpec>) =>
    controller.updateClip(clip.id, { colorGrading: { ...grading, ...patch } });
  const slider = (
    key: ColorGradingNumberKey,
    label: string,
    minimum: number,
    maximum: number,
    suffix = "",
    step = 1,
  ) => (
    <label className="range-field" key={key}>
      <span>{t(label)}</span>
      <Slider
        aria-label={t(label)}
        value={grading[key]}
        min={minimum}
        max={maximum}
        step={step}
        disabled={!grading.enabled}
        onChange={(event) => update({ [key]: Number(event.target.value) })}
      />
      <output>
        {grading[key]}
        {suffix}
      </output>
    </label>
  );
  const channel = (key: ColorGradingNumberKey, label: string) => (
    <NumberField
      key={key}
      label={label}
      value={grading[key]}
      suffix="%"
      disabled={!grading.enabled}
      onChange={(value) => update({ [key]: Math.max(-100, Math.min(100, value)) })}
    />
  );
  return (
    <div className={`color-grading-editor ${grading.enabled ? "" : "disabled"}`}>
      <div className="color-grading-toolbar">
        <label>
          <Checkbox checked={grading.enabled} onChange={(event) => update({ enabled: event.target.checked })} />{" "}
          {t("有効")}
        </label>
        <Select
          aria-label={t("カラープリセット")}
          defaultValue=""
          onChange={(event) => {
            update({
              ...resolveColorGrading(),
              ...COLOR_GRADING_PRESETS[event.target.value],
              enabled: grading.enabled,
            });
            event.currentTarget.value = "";
          }}
        >
          <option value="" disabled>
            {t("プリセット")}
          </option>
          <option value="neutral">{t("ニュートラル")}</option>
          <option value="warm">{t("ウォーム")}</option>
          <option value="cool">{t("クール")}</option>
          <option value="cinema">{t("シネマ")}</option>
          <option value="faded">{t("フェード")}</option>
        </Select>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => update({ ...resolveColorGrading(), enabled: grading.enabled })}
        >
          {t("リセット")}
        </Button>
      </div>
      <div className="color-grading-group">
        <strong>{t("基本補正")}</strong>
        {slider("exposure", "露出", -5, 5, " EV", 0.1)}
        {slider("temperature", "色温度", -100, 100)}
        {slider("tint", "色かぶり", -100, 100)}
        {slider("contrast", "コントラスト", -100, 100)}
      </div>
      <div className="color-grading-group">
        <strong>{t("トーン")}</strong>
        {slider("highlights", "ハイライト", -100, 100)}
        {slider("shadows", "シャドウ", -100, 100)}
        {slider("whites", "白レベル", -100, 100)}
        {slider("blacks", "黒レベル", -100, 100)}
      </div>
      <div className="color-grading-group">
        <strong>{t("カラー")}</strong>
        {slider("saturation", "彩度", -100, 100)}
        {slider("vibrance", "自然な彩度", -100, 100)}
        {slider("hue", "色相", -180, 180, "°")}
        {slider("fade", "フェード", 0, 100, "%")}
      </div>
      <div className="color-grading-group color-wheels">
        <strong>Lift / Gamma / Gain</strong>
        <small>{t("各トーン域の RGB バランス")}</small>
        <div className="color-channel-row">
          <b>Lift</b>
          {channel("liftRed", "R")}
          {channel("liftGreen", "G")}
          {channel("liftBlue", "B")}
        </div>
        <div className="color-channel-row">
          <b>Gamma</b>
          {channel("gammaRed", "R")}
          {channel("gammaGreen", "G")}
          {channel("gammaBlue", "B")}
        </div>
        <div className="color-channel-row">
          <b>Gain</b>
          {channel("gainRed", "R")}
          {channel("gainGreen", "G")}
          {channel("gainBlue", "B")}
        </div>
      </div>
    </div>
  );
}

function RealtimeLayerInspector({
  clips,
  currentTime,
  fps,
  selectedClipId,
  onSelect,
  onToggleVisibility,
}: {
  clips: TimelineClip[];
  currentTime: number;
  fps: number;
  selectedClipId: string | null;
  onSelect: (id: string) => void;
  onToggleVisibility: (id: string, visible: boolean) => void;
}) {
  const { t } = useI18n();
  const names = new Map(clips.map((clip) => [clip.id, clip.name]));
  const activeLayers = clips
    .filter((clip) => clip.kind !== "group" && currentTime >= clip.start && currentTime < clip.start + clip.duration)
    .sort((a, b) => (b.positionZ ?? 0) - (a.positionZ ?? 0));
  const frame = Math.max(0, Math.floor(currentTime * fps));
  const kindLabel: Record<TimelineClip["kind"], string> = {
    video: t("映像"),
    audio: t("音声"),
    title: t("テキスト"),
    object: "3D",
    filter: t("フィルター"),
    group: t("グループ"),
  };
  return (
    <div className="realtime-layer-inspector" data-active-layers={activeLayers.length}>
      <div className="layer-inspector-head">
        <div>
          <span className="layer-live">
            <i />
            LIVE
          </span>
          <time dateTime={`PT${currentTime}S`}>{formatLayerTime(currentTime, fps)}</time>
        </div>
        <small>{frame} FRAME</small>
      </div>
      <div className="layer-inspector-summary">
        <span>{t("再生ヘッド上のレイヤー")}</span>
        <strong>{activeLayers.length}</strong>
      </div>
      {activeLayers.length === 0 ? (
        <div className="layer-inspector-empty">
          <span>NO ACTIVE LAYERS</span>
          <small>{t("再生ヘッドをクリップの上へ移動してください")}</small>
        </div>
      ) : (
        <div className="layer-inspector-list">
          {activeLayers.map((clip, index) => {
            const elapsed = Math.max(0, currentTime - clip.start);
            const progress = Math.max(0, Math.min(100, (elapsed / Math.max(0.001, clip.duration)) * 100));
            const hidden = clip.visible === false;
            return (
              <div
                className={`layer-inspector-item ${clip.id === selectedClipId ? "selected" : ""} ${hidden ? "hidden" : ""}`}
                key={clip.id}
              >
                <Button
                  variant="ghost"
                  type="button"
                  className="layer-inspector-select"
                  aria-label={t("{name}レイヤーを選択", { name: clip.name })}
                  aria-pressed={clip.id === selectedClipId}
                  onClick={() => onSelect(clip.id)}
                >
                  <span className="layer-rank">{String(index + 1).padStart(2, "0")}</span>
                  <span className="layer-color" style={{ background: clip.color }} />
                  <span className="layer-main">
                    <span className="layer-name">
                      <strong>{clip.name}</strong>
                      <small>
                        {kindLabel[clip.kind]}
                        {hidden ? ` · ${t("非表示")}` : ""}
                      </small>
                    </span>
                    <span className="layer-progress">
                      <i style={{ width: `${progress}%`, background: clip.color }} />
                    </span>
                    <span className="layer-metrics">
                      <span>Y {Math.round(clip.y)}</span>
                      <span>Z {(clip.positionZ ?? 0).toFixed(1)}</span>
                      <span>3D L{clip.layer ?? 0}</span>
                      <span>
                        {elapsed.toFixed(2)} / {clip.duration.toFixed(2)}s
                      </span>
                    </span>
                    {(clip.groupId || clip.parentId) && (
                      <span className="layer-parent">
                        <ArrowHookDownRight16Regular />
                        {names.get(clip.groupId ?? clip.parentId!) ?? t("親レイヤー")}
                      </span>
                    )}
                  </span>
                </Button>
                {isVisualClip(clip) && (
                  <Button
                    variant="ghost"
                    type="button"
                    className={`layer-visibility-toggle ${hidden ? "off" : ""}`}
                    aria-label={t("{name}を{state}にする", { name: clip.name, state: t(hidden ? "表示" : "非表示") })}
                    aria-pressed={!hidden}
                    title={t(hidden ? "非表示（クリックで表示）" : "表示中（クリックで非表示）")}
                    onClick={() => onToggleVisibility(clip.id, hidden)}
                  >
                    {hidden ? <EyeOff /> : <Eye />}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function formatLayerTime(seconds: number, fps: number) {
  const safeFps = Math.max(1, fps);
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(wholeSeconds / 60);
  const remainder = wholeSeconds % 60;
  const frames = Math.floor(Math.max(0, seconds - wholeSeconds) * safeFps);
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

function BezierEditor({
  easing = { x1: 0.33, y1: 0, x2: 0.67, y2: 1 },
  onChange,
}: {
  easing?: import("../core/interface").ClipKeyframe["easing"];
  onChange: (value: { x1: number; y1: number; x2: number; y2: number }) => void;
}) {
  const { t } = useI18n();
  const update = (key: keyof typeof easing, value: number) =>
    onChange({
      ...easing,
      [key]: key === "x1" || key === "x2" ? Math.max(0, Math.min(1, value)) : Math.max(-3, Math.min(3, value)),
    });
  const beginHandleDrag = (index: 1 | 2, event: React.PointerEvent<SVGCircleElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!rect) return;
    const move = (pointer: PointerEvent) => {
      const svgX = ((pointer.clientX - rect.left) / Math.max(1, rect.width)) * 64;
      const svgY = ((pointer.clientY - rect.top) / Math.max(1, rect.height)) * 60;
      const x = Math.max(0, Math.min(1, (svgX - 4) / 56));
      const y = Math.max(-3, Math.min(3, (56 - svgY) / 52));
      onChange(index === 1 ? { ...easing, x1: x, y1: y } : { ...easing, x2: x, y2: y });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
    window.addEventListener("pointercancel", end, { once: true });
  };
  const path = `M 4 56 C ${4 + easing.x1 * 56} ${56 - easing.y1 * 52}, ${4 + easing.x2 * 56} ${56 - easing.y2 * 52}, 60 4`;
  return (
    <div className="bezier-editor">
      <svg viewBox="0 0 64 60" aria-label={t("Bezierカーブ")}>
        <path className="bezier-grid" d="M4 4V56H60M4 30H60M32 4V56" />
        <path
          className="bezier-handles"
          d={`M4 56L${4 + easing.x1 * 56} ${56 - easing.y1 * 52}M60 4L${4 + easing.x2 * 56} ${56 - easing.y2 * 52}`}
        />
        <path className="bezier-curve" d={path} />
        <circle
          aria-label={t("Bezier入力ハンドル")}
          cx={4 + easing.x1 * 56}
          cy={56 - easing.y1 * 52}
          r="3"
          onPointerDown={(event) => beginHandleDrag(1, event)}
        />
        <circle
          aria-label={t("Bezier出力ハンドル")}
          cx={4 + easing.x2 * 56}
          cy={56 - easing.y2 * 52}
          r="3"
          onPointerDown={(event) => beginHandleDrag(2, event)}
        />
      </svg>
      <div>
        <NumberField label="In X" value={easing.x1} onChange={(value) => update("x1", value)} />
        <NumberField label="In Y" value={easing.y1} onChange={(value) => update("y1", value)} />
        <NumberField label="Out X" value={easing.x2} onChange={(value) => update("x2", value)} />
        <NumberField label="Out Y" value={easing.y2} onChange={(value) => update("y2", value)} />
      </div>
      <div className="bezier-presets">
        <Button variant="ghost" onClick={() => onChange({ x1: 0.42, y1: 0, x2: 1, y2: 1 })}>
          Ease In
        </Button>
        <Button variant="ghost" onClick={() => onChange({ x1: 0, y1: 0, x2: 0.58, y2: 1 })}>
          Ease Out
        </Button>
        <Button variant="ghost" onClick={() => onChange({ x1: 0.42, y1: 0, x2: 0.58, y2: 1 })}>
          Ease
        </Button>
      </div>
    </div>
  );
}

function MaskStack({
  clip,
  masks,
  assets,
  embedded = false,
}: {
  clip: TimelineClip;
  masks: ClipMask[];
  assets: MediaAsset[];
  embedded?: boolean;
}) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const clipId = clip.id;
  const fitSourceSize = (mask: ClipMask) => {
    const source = assets.find((asset) => asset.id === mask.sourceAssetId);
    const target = assets.find((asset) => asset.id === clip.assetId);
    if (!source?.width || !source.height) return;
    const sourceAspect = source.width / source.height;
    const targetAspect = target?.width && target.height ? target.width / target.height : 1;
    const height = (100 * targetAspect) / sourceAspect;
    controller.updateMask(
      clipId,
      mask.id,
      height <= 100 ? { width: 100, height } : { width: (100 * sourceAspect) / targetAspect, height: 100 },
    );
  };
  return (
    <div className={`${embedded ? "embedded-property-stack" : "inspector-section"} mask-stack`}>
      <div className={embedded ? "embedded-stack-heading" : "section-title"}>
        <span>{t("マスク要素")}</span>
        <small>{masks.length}</small>
        <Button size="sm" variant="ghost" onClick={() => controller.addMask(clipId, "rectangle")}>
          <Plus />
          {t("追加")}
        </Button>
      </div>
      <div className="section-body">
        {masks.length === 0 && <div className="effect-empty">{t("映像・画像の表示範囲を制限します")}</div>}
        {masks.map((mask) => (
          <div className={`mask-card ${mask.enabled ? "" : "disabled"}`} key={mask.id}>
            <div className="mask-card-header">
              <Button
                variant="ghost"
                className="effect-enable"
                onClick={() => controller.updateMask(clipId, mask.id, { enabled: !mask.enabled })}
              >
                {mask.enabled ? <Eye /> : <EyeOff />}
              </Button>
              <Input
                aria-label={t("マスク名")}
                value={mask.name}
                onChange={(event) => controller.updateMask(clipId, mask.id, { name: event.target.value })}
              />
              <Button
                variant="ghost"
                aria-label={t("マスクを削除")}
                onClick={() => controller.removeMask(clipId, mask.id)}
              >
                <Trash2 />
              </Button>
            </div>
            {mask.enabled && (
              <>
                <div className="field-grid">
                  <label className="select-field">
                    <span>{t("形")}</span>
                    <Select
                      value={mask.shape}
                      onChange={(event) =>
                        controller.updateMask(clipId, mask.id, { shape: event.target.value as ClipMask["shape"] })
                      }
                    >
                      <option value="rectangle">{t("矩形")}</option>
                      <option value="ellipse">{t("楕円")}</option>
                      <option value="roundedRectangle">{t("角丸矩形")}</option>
                      <option value="diamond">{t("菱形")}</option>
                      <option value="star">{t("星形")}</option>
                    </Select>
                  </label>
                  <label className="select-field">
                    <span>{t("合成")}</span>
                    <Select
                      value={mask.mode}
                      onChange={(event) =>
                        controller.updateMask(clipId, mask.id, { mode: event.target.value as ClipMask["mode"] })
                      }
                    >
                      <option value="add">{t("加算")}</option>
                      <option value="subtract">{t("減算")}</option>
                      <option value="intersect">{t("交差")}</option>
                    </Select>
                  </label>
                </div>
                <div className="field-grid">
                  <label className="select-field">
                    <span>{t("画像マスク")}</span>
                    <Select
                      value={mask.sourceAssetId ?? ""}
                      onChange={(event) =>
                        controller.updateMask(clipId, mask.id, { sourceAssetId: event.target.value || undefined })
                      }
                    >
                      <option value="">{t("使用しない")}</option>
                      {assets
                        .filter((asset) => asset.kind === "image")
                        .map((asset) => (
                          <option value={asset.id} key={asset.id}>
                            {asset.name}
                          </option>
                        ))}
                    </Select>
                  </label>
                  {mask.sourceAssetId && (
                    <label className="select-field">
                      <span>{t("チャンネル")}</span>
                      <Select
                        value={mask.sourceChannel ?? "alpha"}
                        onChange={(event) =>
                          controller.updateMask(clipId, mask.id, {
                            sourceChannel: event.target.value as ClipMask["sourceChannel"],
                          })
                        }
                      >
                        <option value="alpha">Alpha</option>
                        <option value="luminance">{t("輝度")}</option>
                      </Select>
                    </label>
                  )}
                </div>
                {mask.sourceAssetId && (
                  <Button size="sm" variant="ghost" onClick={() => fitSourceSize(mask)}>
                    {t("元画像の縦横比に合わせる")}
                  </Button>
                )}
                <div className="field-grid">
                  <NumberField
                    label="X"
                    value={mask.x}
                    suffix="%"
                    onChange={(x) => controller.updateMask(clipId, mask.id, { x })}
                  />
                  <NumberField
                    label="Y"
                    value={mask.y}
                    suffix="%"
                    onChange={(y) => controller.updateMask(clipId, mask.id, { y })}
                  />
                </div>
                <div className="field-grid">
                  <NumberField
                    label="幅"
                    value={mask.width}
                    suffix="%"
                    onChange={(width) => controller.updateMask(clipId, mask.id, { width: Math.max(0.1, width) })}
                  />
                  <NumberField
                    label="高さ"
                    value={mask.height}
                    suffix="%"
                    onChange={(height) => controller.updateMask(clipId, mask.id, { height: Math.max(0.1, height) })}
                  />
                </div>
                <div className="field-grid">
                  <NumberField
                    label="ぼかし"
                    value={mask.feather}
                    suffix="%"
                    onChange={(feather) => controller.updateMask(clipId, mask.id, { feather: Math.max(0, feather) })}
                  />
                  <NumberField
                    label="不透明度"
                    value={mask.opacity}
                    suffix="%"
                    onChange={(opacity) =>
                      controller.updateMask(clipId, mask.id, { opacity: Math.max(0, Math.min(100, opacity)) })
                    }
                  />
                </div>
                <div className="field-grid">
                  <NumberField
                    label="回転"
                    value={mask.rotation ?? 0}
                    suffix="°"
                    onChange={(rotation) => controller.updateMask(clipId, mask.id, { rotation })}
                  />
                  {mask.shape === "roundedRectangle" && (
                    <NumberField
                      label="角丸"
                      value={mask.roundness ?? 25}
                      suffix="%"
                      onChange={(roundness) =>
                        controller.updateMask(clipId, mask.id, { roundness: Math.max(0, Math.min(100, roundness)) })
                      }
                    />
                  )}
                </div>
                <label className="checkbox-field">
                  <Checkbox
                    checked={mask.inverted}
                    onChange={(event) => controller.updateMask(clipId, mask.id, { inverted: event.target.checked })}
                  />{" "}
                  {t("反転")}
                </label>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function EffectColorField({
  clipId,
  effect,
  prefix = "",
  fallback,
  label = "色",
}: {
  clipId: string;
  effect: ClipEffect;
  prefix?: string;
  fallback?: readonly number[];
  label?: string;
}) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const defaults = fallback ?? (prefix === "target" ? [0, 0, 100] : [100, 100, 100]);
  const channels = ["red", "green", "blue"] as const;
  const value = `#${channels
    .map((channel, index) =>
      Math.round((Math.max(0, Math.min(100, effect.params[`${prefix}${channel}`] ?? defaults[index])) * 255) / 100)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
  return (
    <ColorPickerField
      key={`${clipId}:${effect.id}:${prefix}`}
      label={t(label)}
      value={value}
      onChange={(hex) => {
        const params = { ...effect.params };
        channels.forEach((channel, index) => {
          params[`${prefix}${channel}`] = (Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255) * 100;
        });
        controller.updateEffect(clipId, effect.id, { params });
      }}
    />
  );
}

function EffectStack({
  clipId,
  effects,
  embedded = false,
}: {
  clipId: string;
  effects: ClipEffect[];
  embedded?: boolean;
}) {
  const { controller } = useEditor(() => null);
  const { t } = useI18n();
  const [kind, setKind] = useState<ClipEffectKind>("brightness");
  const updateParam = (effect: ClipEffect, key: string, value: number) =>
    controller.updateEffect(clipId, effect.id, { params: { ...effect.params, [key]: value } });
  return (
    <div className={`${embedded ? "embedded-property-stack" : "inspector-section"} effect-stack`}>
      <div className={embedded ? "embedded-stack-heading" : "section-title"}>
        <SlidersHorizontal />
        <span>{t("効果要素")}</span>
        <small>{effects.length}</small>
      </div>
      <div className="effect-add-row">
        <Select
          aria-label={t("追加する効果")}
          value={kind}
          onChange={(event) => setKind(event.target.value as ClipEffectKind)}
        >
          <optgroup label={t("基本")}>
            <option value="transform">{t("変形")}</option>
            <option value="meshDeform">{t("メッシュ変形")}</option>
            <option value="opacity">{t("透明度")}</option>
            <option value="pixelate">{t("ピクセル化")}</option>
            <option value="wipe">{t("ワイプ")}</option>
          </optgroup>
          <optgroup label={t("色・光")}>
            <option value="brightness">{t("明るさ")}</option>
            <option value="contrast">{t("コントラスト")}</option>
            <option value="saturation">{t("彩度")}</option>
            <option value="gamma">{t("ガンマ")}</option>
            <option value="hue">{t("色相")}</option>
            <option value="tint">{t("色調")}</option>
            <option value="monochrome">{t("単色化")}</option>
            <option value="invert">{t("反転")}</option>
            <option value="colorRange">{t("特定色域変換")}</option>
            <option value="colorShift">{t("色ずれ")}</option>
            <option value="gradient">{t("グラデーション")}</option>
            <option value="noise">{t("ノイズ")}</option>
            <option value="vignette">{t("ビネット")}</option>
            <option value="emission">{t("発光")}</option>
            <option value="glow">{t("グロー")}</option>
          </optgroup>
          <optgroup label={t("キー・輪郭")}>
            <option value="chromaKey">{t("クロマキー")}</option>
            <option value="colorKey">{t("カラーキー")}</option>
            <option value="luminanceKey">{t("ルミナンスキー")}</option>
            <option value="edge">{t("エッジ抽出")}</option>
            <option value="sharpen">{t("シャープ")}</option>
            <option value="outline">{t("縁取り")}</option>
            <option value="shadow">{t("シャドー")}</option>
          </optgroup>
          <optgroup label={t("ぼかし・変形")}>
            <option value="blur">{t("ぼかし")}</option>
            <option value="boundaryBlur">{t("境界ぼかし")}</option>
            <option value="radialBlur">{t("放射ブラー")}</option>
            <option value="directionalBlur">{t("方向ブラー")}</option>
            <option value="lensBlur">{t("レンズブラー")}</option>
            <option value="displacement">{t("ディスプレイスメントマップ")}</option>
          </optgroup>
        </Select>
        <Button size="icon" aria-label={t("効果を追加")} onClick={() => controller.addEffect(clipId, kind)}>
          <Plus />
        </Button>
      </div>
      <div className="effect-list">
        {effects.length === 0 && <div className="effect-empty">{t("効果を追加すると上から順に合成されます")}</div>}
        {effects.map((effect, index) => (
          <div
            className={`effect-card ${effect.enabled ? "" : "disabled"}`}
            key={effect.id}
            data-effect-kind={effect.kind}
          >
            <div className="effect-card-header">
              <Button
                variant="ghost"
                className="effect-enable"
                aria-label={t("{name}を{state}化", { name: effect.name, state: t(effect.enabled ? "無効" : "有効") })}
                onClick={() => controller.updateEffect(clipId, effect.id, { enabled: !effect.enabled })}
              >
                {effect.enabled ? <Eye /> : <EyeOff />}
              </Button>
              <span className="effect-order">{String(index + 1).padStart(2, "0")}</span>
              <strong>{effect.name}</strong>
              <Button
                variant="ghost"
                aria-label={t("上へ")}
                disabled={index === 0}
                onClick={() => controller.moveEffect(clipId, effect.id, -1)}
              >
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                aria-label={t("下へ")}
                disabled={index === effects.length - 1}
                onClick={() => controller.moveEffect(clipId, effect.id, 1)}
              >
                <ArrowDown />
              </Button>
              <Button
                variant="ghost"
                aria-label={t("効果を削除")}
                onClick={() => controller.removeEffect(clipId, effect.id)}
              >
                <Trash2 />
              </Button>
            </div>
            {effect.enabled && (
              <div className="effect-params">
                {effect.kind === "transform" && (
                  <>
                    <div className="field-grid">
                      <NumberField
                        label="位置 X"
                        value={effect.params.x ?? 0}
                        onChange={(value) => updateParam(effect, "x", value)}
                      />
                      <NumberField
                        label="Y"
                        value={effect.params.y ?? 0}
                        onChange={(value) => updateParam(effect, "y", value)}
                      />
                    </div>
                    <div className="field-grid">
                      <NumberField
                        label="拡大率"
                        suffix="%"
                        value={effect.params.scale ?? 100}
                        onChange={(value) => updateParam(effect, "scale", value)}
                      />
                      <NumberField
                        label="回転"
                        suffix="°"
                        value={effect.params.rotation ?? 0}
                        onChange={(value) => updateParam(effect, "rotation", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "meshDeform" && (
                  <>
                    <label className="range-field">
                      <span>{t("変形量")}</span>
                      <Slider
                        value={effect.params.amount ?? 25}
                        min={-200}
                        max={200}
                        onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                      />
                      <output>{effect.params.amount ?? 25}%</output>
                    </label>
                    <div className="field-grid">
                      <NumberField
                        label="周波数"
                        value={effect.params.frequency ?? 2}
                        onChange={(value) => updateParam(effect, "frequency", Math.max(0, value))}
                      />
                      <NumberField
                        label="方向"
                        suffix="°"
                        value={effect.params.angle ?? 0}
                        onChange={(value) => updateParam(effect, "angle", value)}
                      />
                    </div>
                    <NumberField
                      label="位相"
                      suffix="°"
                      value={effect.params.phase ?? 0}
                      onChange={(value) => updateParam(effect, "phase", value)}
                    />
                  </>
                )}
                {effect.kind === "brightness" && (
                  <label className="range-field">
                    <span>{t("明るさ")}</span>
                    <Slider
                      value={effect.params.amount ?? 0}
                      min={-100}
                      max={100}
                      onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                    />
                    <output>{effect.params.amount ?? 0}</output>
                  </label>
                )}
                {effect.kind === "contrast" && (
                  <label className="range-field">
                    <span>{t("コントラスト")}</span>
                    <Slider
                      value={effect.params.amount ?? 0}
                      min={-100}
                      max={200}
                      onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                    />
                    <output>{effect.params.amount ?? 0}</output>
                  </label>
                )}
                {effect.kind === "saturation" && (
                  <label className="range-field">
                    <span>{t("彩度")}</span>
                    <Slider
                      value={effect.params.amount ?? 100}
                      min={0}
                      max={300}
                      onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                    />
                    <output>{effect.params.amount ?? 100}%</output>
                  </label>
                )}
                {effect.kind === "gamma" && (
                  <label className="range-field">
                    <span>{t("ガンマ")}</span>
                    <Slider
                      value={effect.params.amount ?? 100}
                      min={10}
                      max={300}
                      onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                    />
                    <output>{effect.params.amount ?? 100}%</output>
                  </label>
                )}
                {effect.kind === "hue" && (
                  <label className="range-field">
                    <span>{t("色相")}</span>
                    <Slider
                      value={effect.params.angle ?? 0}
                      min={-180}
                      max={180}
                      onChange={(event) => updateParam(effect, "angle", Number(event.target.value))}
                    />
                    <output>{effect.params.angle ?? 0}°</output>
                  </label>
                )}
                {effect.kind === "tint" && <EffectColorField clipId={clipId} effect={effect} />}
                {effect.kind === "opacity" && (
                  <label className="range-field">
                    <span>{t("透明度")}</span>
                    <Slider
                      value={effect.params.amount ?? 100}
                      min={0}
                      max={100}
                      onChange={(event) => updateParam(effect, "amount", Number(event.target.value))}
                    />
                    <output>{effect.params.amount ?? 100}%</output>
                  </label>
                )}
                {effect.kind === "chromaKey" && (
                  <>
                    <EffectColorField clipId={clipId} effect={effect} fallback={[0, 100, 0]} />
                    <div className="field-grid">
                      <NumberField
                        label="しきい値"
                        value={effect.params.threshold ?? 20}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "threshold", value)}
                      />
                      <NumberField
                        label="ぼかし"
                        value={effect.params.softness ?? 10}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "softness", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "vignette" && (
                  <div className="field-grid">
                    <NumberField
                      label="量"
                      value={effect.params.amount ?? 35}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "amount", value)}
                    />
                    <NumberField
                      label="サイズ"
                      value={effect.params.size ?? 65}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "size", value)}
                    />
                  </div>
                )}
                {effect.kind === "pixelate" && (
                  <NumberField
                    label="セル数"
                    value={effect.params.size ?? 8}
                    onChange={(value) => updateParam(effect, "size", Math.max(1, value))}
                  />
                )}
                {effect.kind === "monochrome" && (
                  <>
                    <NumberField
                      label="量"
                      value={effect.params.amount ?? 100}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "amount", Math.max(0, Math.min(100, value)))}
                    />
                    <EffectColorField clipId={clipId} effect={effect} />
                  </>
                )}
                {effect.kind === "invert" && (
                  <>
                    <NumberField
                      label="量"
                      value={effect.params.amount ?? 100}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "amount", Math.max(0, Math.min(100, value)))}
                    />
                    <label className="checkbox-field">
                      <Checkbox
                        checked={Boolean(effect.params.alpha)}
                        onChange={(event) => updateParam(effect, "alpha", event.target.checked ? 1 : 0)}
                      />{" "}
                      {t("アルファも反転")}
                    </label>
                  </>
                )}
                {effect.kind === "colorKey" && (
                  <>
                    <EffectColorField clipId={clipId} effect={effect} />
                    <div className="field-grid">
                      <NumberField
                        label="しきい値"
                        value={effect.params.threshold ?? 20}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "threshold", value)}
                      />
                      <NumberField
                        label="ぼかし"
                        value={effect.params.softness ?? 10}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "softness", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "luminanceKey" && (
                  <>
                    <div className="field-grid">
                      <NumberField
                        label="しきい値"
                        value={effect.params.threshold ?? 50}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "threshold", value)}
                      />
                      <NumberField
                        label="ぼかし"
                        value={effect.params.softness ?? 10}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "softness", value)}
                      />
                    </div>
                    <label className="checkbox-field">
                      <Checkbox
                        checked={Boolean(effect.params.invert)}
                        onChange={(event) => updateParam(effect, "invert", event.target.checked ? 1 : 0)}
                      />{" "}
                      {t("明部を残す")}
                    </label>
                  </>
                )}
                {effect.kind === "colorRange" && (
                  <>
                    <span className="effect-param-caption">{t("変換元")}</span>
                    <EffectColorField clipId={clipId} effect={effect} prefix="source" />
                    <span className="effect-param-caption">{t("変換先")}</span>
                    <EffectColorField clipId={clipId} effect={effect} prefix="target" />
                    <div className="field-grid">
                      <NumberField
                        label="許容範囲"
                        value={effect.params.tolerance ?? 20}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "tolerance", value)}
                      />
                      <NumberField
                        label="ぼかし"
                        value={effect.params.softness ?? 10}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "softness", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "colorShift" && (
                  <div className="field-grid">
                    <NumberField
                      label="ずれ量"
                      value={effect.params.amount ?? 4}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "amount", value)}
                    />
                    <NumberField
                      label="方向"
                      value={effect.params.angle ?? 0}
                      suffix="°"
                      onChange={(value) => updateParam(effect, "angle", value)}
                    />
                  </div>
                )}
                {effect.kind === "gradient" && (
                  <>
                    <span className="effect-param-caption">{t("開始色")}</span>
                    <EffectColorField clipId={clipId} effect={effect} prefix="start" />
                    <span className="effect-param-caption">{t("終了色")}</span>
                    <EffectColorField clipId={clipId} effect={effect} prefix="end" />
                    <div className="field-grid">
                      <NumberField
                        label="量"
                        value={effect.params.amount ?? 100}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "amount", value)}
                      />
                      <NumberField
                        label="角度"
                        value={effect.params.angle ?? 0}
                        suffix="°"
                        onChange={(value) => updateParam(effect, "angle", value)}
                      />
                    </div>
                    <NumberField
                      label="位置"
                      value={effect.params.offset ?? 0}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "offset", value)}
                    />
                  </>
                )}
                {effect.kind === "noise" && (
                  <>
                    <div className="field-grid">
                      <NumberField
                        label="量"
                        value={effect.params.amount ?? 15}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "amount", value)}
                      />
                      <NumberField
                        label="細かさ"
                        value={effect.params.scale ?? 120}
                        onChange={(value) => updateParam(effect, "scale", Math.max(1, value))}
                      />
                    </div>
                    <NumberField
                      label="シード"
                      value={effect.params.seed ?? 0}
                      onChange={(value) => updateParam(effect, "seed", value)}
                    />
                    <label className="checkbox-field">
                      <Checkbox
                        checked={Boolean(effect.params.monochrome)}
                        onChange={(event) => updateParam(effect, "monochrome", event.target.checked ? 1 : 0)}
                      />{" "}
                      {t("単色ノイズ")}
                    </label>
                  </>
                )}
                {effect.kind === "edge" && (
                  <>
                    <div className="field-grid">
                      <NumberField
                        label="強さ"
                        value={effect.params.amount ?? 100}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "amount", value)}
                      />
                      <NumberField
                        label="幅"
                        value={effect.params.radius ?? 1}
                        suffix="px"
                        onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                      />
                    </div>
                    <label className="checkbox-field">
                      <Checkbox
                        checked={Boolean(effect.params.monochrome)}
                        onChange={(event) => updateParam(effect, "monochrome", event.target.checked ? 1 : 0)}
                      />{" "}
                      {t("単色")}
                    </label>
                  </>
                )}
                {effect.kind === "sharpen" && (
                  <div className="field-grid">
                    <NumberField
                      label="強さ"
                      value={effect.params.amount ?? 50}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "amount", Math.max(0, value))}
                    />
                    <NumberField
                      label="半径"
                      value={effect.params.radius ?? 1}
                      suffix="px"
                      onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                    />
                  </div>
                )}
                {(effect.kind === "blur" || effect.kind === "boundaryBlur") && (
                  <div className="field-grid">
                    <NumberField
                      label="半径"
                      value={effect.params.radius ?? 4}
                      suffix="px"
                      onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                    />
                    <NumberField
                      label="量"
                      value={effect.params.amount ?? 100}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "amount", Math.max(0, Math.min(100, value)))}
                    />
                  </div>
                )}
                {effect.kind === "radialBlur" && (
                  <>
                    <NumberField
                      label="量"
                      value={effect.params.amount ?? 12}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "amount", value)}
                    />
                    <div className="field-grid">
                      <NumberField
                        label="中心 X"
                        value={effect.params.centerX ?? 50}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "centerX", value)}
                      />
                      <NumberField
                        label="中心 Y"
                        value={effect.params.centerY ?? 50}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "centerY", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "directionalBlur" && (
                  <div className="field-grid">
                    <NumberField
                      label="半径"
                      value={effect.params.radius ?? 8}
                      suffix="px"
                      onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                    />
                    <NumberField
                      label="方向"
                      value={effect.params.angle ?? 0}
                      suffix="°"
                      onChange={(value) => updateParam(effect, "angle", value)}
                    />
                  </div>
                )}
                {effect.kind === "lensBlur" && (
                  <NumberField
                    label="半径"
                    value={effect.params.radius ?? 6}
                    suffix="px"
                    onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                  />
                )}
                {(effect.kind === "emission" || effect.kind === "glow") && (
                  <>
                    <EffectColorField clipId={clipId} effect={effect} />
                    <div className="field-grid">
                      <NumberField
                        label="強さ"
                        value={effect.params.amount ?? 100}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "amount", Math.max(0, value))}
                      />
                      <NumberField
                        label="半径"
                        value={effect.params.radius ?? (effect.kind === "glow" ? 8 : 3)}
                        suffix="px"
                        onChange={(value) => updateParam(effect, "radius", Math.max(0.25, value))}
                      />
                    </div>
                    <NumberField
                      label="しきい値"
                      value={effect.params.threshold ?? 55}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "threshold", value)}
                    />
                  </>
                )}
                {effect.kind === "outline" && (
                  <>
                    <EffectColorField clipId={clipId} effect={effect} />
                    <div className="field-grid">
                      <NumberField
                        label="幅"
                        value={effect.params.width ?? 2}
                        suffix="px"
                        onChange={(value) => updateParam(effect, "width", Math.max(0.25, value))}
                      />
                      <NumberField
                        label="不透明度"
                        value={effect.params.opacity ?? 100}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "opacity", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "shadow" && (
                  <>
                    <EffectColorField clipId={clipId} effect={effect} />
                    <div className="field-grid">
                      <NumberField
                        label="距離"
                        value={effect.params.distance ?? 8}
                        suffix="px"
                        onChange={(value) => updateParam(effect, "distance", Math.max(0, value))}
                      />
                      <NumberField
                        label="方向"
                        value={effect.params.angle ?? 45}
                        suffix="°"
                        onChange={(value) => updateParam(effect, "angle", value)}
                      />
                    </div>
                    <div className="field-grid">
                      <NumberField
                        label="ぼかし"
                        value={effect.params.blur ?? 3}
                        suffix="px"
                        onChange={(value) => updateParam(effect, "blur", Math.max(0.25, value))}
                      />
                      <NumberField
                        label="不透明度"
                        value={effect.params.opacity ?? 60}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "opacity", value)}
                      />
                    </div>
                  </>
                )}
                {effect.kind === "wipe" && (
                  <>
                    <div className="field-grid">
                      <NumberField
                        label="進行"
                        value={effect.params.progress ?? 50}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "progress", Math.max(0, Math.min(100, value)))}
                      />
                      <NumberField
                        label="方向"
                        value={effect.params.angle ?? 0}
                        suffix="°"
                        onChange={(value) => updateParam(effect, "angle", value)}
                      />
                    </div>
                    <NumberField
                      label="ぼかし"
                      value={effect.params.softness ?? 2}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "softness", Math.max(0, value))}
                    />
                  </>
                )}
                {effect.kind === "displacement" && (
                  <>
                    <NumberField
                      label="変形量"
                      value={effect.params.amount ?? 10}
                      suffix="%"
                      onChange={(value) => updateParam(effect, "amount", value)}
                    />
                    <div className="field-grid">
                      <NumberField
                        label="マップ X"
                        value={effect.params.mapOffsetX ?? 0}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "mapOffsetX", value)}
                      />
                      <NumberField
                        label="マップ Y"
                        value={effect.params.mapOffsetY ?? 0}
                        suffix="%"
                        onChange={(value) => updateParam(effect, "mapOffsetY", value)}
                      />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function MetadataView({
  clip,
  asset,
  fps,
}: {
  clip?: import("../core/interface").TimelineClip;
  asset?: import("../core/interface").MediaAsset;
  fps: number;
}) {
  const { t, locale } = useI18n();
  if (!clip && !asset) return <div className="metadata-empty">{t("メディアまたはクリップを選択してください")}</div>;
  const rows: Array<[string, string]> = [
    ["名前", asset?.name ?? clip?.name ?? "—"],
    ["種類", asset?.kind.toUpperCase() ?? clip?.kind.toUpperCase() ?? "—"],
    ["コーデック", asset?.codec ?? "—"],
    ["解像度", asset?.width && asset.height ? `${asset.width} × ${asset.height}` : "—"],
    ["メディア長", asset?.duration ? formatMetadataTime(asset.duration, fps, t) : t("静止画")],
    ["ファイルサイズ", asset ? formatBytes(asset.size) : "—"],
    [
      "ソースI/O",
      asset?.sourceProfile
        ? `Media Buffer · ${asset.sourceProfile.readOperations} chunks · ${formatBytes(asset.sourceProfile.bytesRead)}`
        : "—",
    ],
    ["最大chunk", asset?.sourceProfile ? formatBytes(asset.sourceProfile.largestRead) : "—"],
    ["クリップ開始", clip ? formatMetadataTime(clip.start, fps, t) : "—"],
    ["クリップ長", clip ? formatMetadataTime(clip.duration, fps, t) : "—"],
    ["ソースオフセット", clip ? formatMetadataTime(clip.offset, fps, t) : "—"],
    [
      "更新日時",
      asset?.lastModified ? new Date(asset.lastModified).toLocaleString(locale === "ja" ? "ja-JP" : "en-US") : "—",
    ],
    ["アセットID", asset?.id ?? "—"],
    ["クリップID", clip?.id ?? "—"],
  ];
  return (
    <div className="metadata-view">
      {rows.map(([label, value]) => (
        <div className="metadata-row" key={label}>
          <span>{t(label)}</span>
          <strong title={value}>{value}</strong>
        </div>
      ))}
    </div>
  );
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatMetadataTime(
  seconds: number,
  fps: number,
  t: (key: string, values?: Record<string, string | number>) => string,
) {
  const frames = Math.round(seconds * fps);
  return t("{seconds} 秒 ({frames} frames)", { seconds: seconds.toFixed(3), frames });
}
