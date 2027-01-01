import { Checkbox, Input, Select } from "../ui/fields";
import {
  Add16Regular as Plus,
  Delete16Regular as Trash2,
  Eye16Regular as Eye,
  EyeOff16Regular as EyeOff,
} from "@fluentui/react-icons";
import { Button } from "../ui/button";

import { useEditor } from "../../core/interface";
import type { ClipMask, MediaAsset, TimelineClip } from "../../core/interface";

import { useI18n } from "../../core/i18n";
import { NumberField } from "./fields";
export function MaskStack({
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
