import { EFFECT_DEFINITIONS, EFFECT_KINDS } from "../../core/domain/effect-catalog";

import { Select } from "../ui/fields";
import {
  Add16Regular as Plus,
  ArrowDown16Regular as ArrowDown,
  ArrowUp16Regular as ArrowUp,
  Delete16Regular as Trash2,
  Eye16Regular as Eye,
  EyeOff16Regular as EyeOff,
  Options16Regular as SlidersHorizontal,
} from "@fluentui/react-icons";
import { Button } from "../ui/button";

import { useState } from "react";
import { useEditor } from "../../core/interface";
import type { ClipEffect } from "../../core/interface";

import { useI18n } from "../../core/i18n";
import { ModulePropertyFields } from "./module-property-fields";
import { contributionProperties } from "../../core/modules/module-properties";
export function EffectStack({
  clipId,
  effects,
  embedded = false,
}: {
  clipId: string;
  effects: ClipEffect[];
  embedded?: boolean;
}) {
  const { state: modules, controller } = useEditor((state) => state.plugins);
  const { t } = useI18n();
  const [kind, setKind] = useState("brightness");
  const moduleEffects = modules
    .filter((module) => module.status === "active")
    .flatMap((module) => (module.effects ?? []).map((effect) => ({ ...effect, moduleId: module.id })));
  const selectedModuleEffect = moduleEffects.find((item) => JSON.stringify([item.moduleId, item.id]) === kind);
  return (
    <div className={`${embedded ? "embedded-property-stack" : "inspector-section"} effect-stack`}>
      <div className={embedded ? "embedded-stack-heading" : "section-title"}>
        <SlidersHorizontal />
        <span>{t("効果要素")}</span>
        <small>{effects.length}</small>
      </div>
      <div className="effect-add-row">
        <Select aria-label={t("追加する効果")} value={kind} onChange={(event) => setKind(event.target.value)}>
          {[...new Set(EFFECT_KINDS.map((kind) => EFFECT_DEFINITIONS[kind].group))].map((group) => (
            <optgroup key={group} label={t(group)}>
              {EFFECT_KINDS.filter((kind) => EFFECT_DEFINITIONS[kind].group === group).map((kind) => (
                <option key={kind} value={kind}>
                  {t(EFFECT_DEFINITIONS[kind].labelKey)}
                </option>
              ))}
            </optgroup>
          ))}
          {moduleEffects.length > 0 && (
            <optgroup label={t("モジュール")}>
              {moduleEffects.map((effect) => (
                <option
                  key={JSON.stringify([effect.moduleId, effect.id])}
                  value={JSON.stringify([effect.moduleId, effect.id])}
                >
                  {effect.name}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
        <Button
          size="icon"
          aria-label={t("効果を追加")}
          onClick={() => {
            if (selectedModuleEffect)
              controller.addModuleEffect(clipId, selectedModuleEffect.moduleId, selectedModuleEffect.id);
            else if (EFFECT_KINDS.includes(kind as (typeof EFFECT_KINDS)[number]))
              controller.addEffect(clipId, kind as (typeof EFFECT_KINDS)[number]);
          }}
        >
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
                <ModulePropertyFields
                  properties={
                    effect.kind === "module"
                      ? contributionProperties(
                          modules
                            .find((module) => module.id === effect.module.moduleId)
                            ?.effects?.find((item) => item.id === effect.module.exportId) ?? {
                            id: effect.module.exportId,
                            name: effect.name,
                          },
                          "effect",
                        )
                      : EFFECT_DEFINITIONS[effect.kind].properties
                  }
                  data={effect}
                  onChange={(key, value) => controller.updateEffectProperty(clipId, effect.id, key, value)}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
