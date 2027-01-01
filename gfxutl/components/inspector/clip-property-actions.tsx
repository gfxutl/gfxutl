import { Checkbox, Input, Select } from "../ui/fields";
import {
  Add16Regular as Plus,
  ArrowDown16Regular as ArrowDown,
  ArrowUp16Regular as ArrowUp,
  ChevronDown16Regular as ChevronDown,
  ChevronRight16Regular as ChevronRight,
  Delete16Regular as Trash2,
} from "@fluentui/react-icons";
import { Button } from "../ui/button";
import { Slider } from "../ui/slider";

import { useState } from "react";
import {
  MAX_TEXT_LETTER_SPACING,
  MIN_TEXT_LETTER_SPACING,
  clampTextLetterSpacing,
  useEditor,
} from "../../core/interface";
import type { ClipPropertyAction, ClipPropertyActionKind, KeyframeProperty, TimelineClip } from "../../core/interface";

import {
  applicableClipActionKinds,
  CLIP_ACTION_LABELS,
  resolveClipPropertyActions,
} from "../../core/interface/clip-actions";

import { useI18n } from "../../core/i18n";
import { NumberField } from "./fields";
import { translateCompositeLabel, keyframeProperties, keyframeValue, BezierEditor } from "./keyframes";
import { ColorGradingEditor } from "./color-grading-editor";
import { MaskStack } from "./mask-stack";
import { EffectStack } from "./effect-stack";
export function ClipPropertyActionStack({ clip, allClips }: { clip: TimelineClip; allClips: TimelineClip[] }) {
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

export function PropertyActionCard({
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

export function ClipPropertyActionBody({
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
