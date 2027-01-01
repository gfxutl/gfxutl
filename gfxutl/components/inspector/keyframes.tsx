import { Disclosure } from "../ui/disclosure";

import { Select } from "../ui/fields";
import { Add16Regular as Plus, Camera16Regular as Camera, Delete16Regular as Trash2 } from "@fluentui/react-icons";
import { Button } from "../ui/button";

import { useState } from "react";
import { textKeyframePropertyOptions, useEditor } from "../../core/interface";
import type {
  ClipMask,
  ColorGradingSpec,
  KeyframeProperty,
  SceneKeyframe,
  SceneSettings,
  TimelineClip,
} from "../../core/interface";

import { resolveClipPropertyActions, resolveColorGrading } from "../../core/interface/clip-actions";

import { useI18n } from "../../core/i18n";
import { BASE_KEYFRAME_PROPERTIES } from "./options";
import { NumberField } from "./fields";
export function translateCompositeLabel(label: string, t: (key: string) => string) {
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

export function keyframeProperties(clip: TimelineClip): Array<[KeyframeProperty, string]> {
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

export function keyframeValue(clip: TimelineClip, property: KeyframeProperty) {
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

export function sceneKeyframeProperties(scene: SceneSettings) {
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

export function SceneKeyframeEditor({
  scene,
  currentTime,
  fps,
}: {
  scene: SceneSettings;
  currentTime: number;
  fps: number;
}) {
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

export function CameraKeyframeInspector({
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

export function BezierEditor({
  easing = { x1: 0.33, y1: 0, x2: 0.67, y2: 1 },
  onChange,
}: {
  easing?: import("../../core/interface").ClipKeyframe["easing"];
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
