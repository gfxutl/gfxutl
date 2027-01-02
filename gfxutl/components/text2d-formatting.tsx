import type { TimelineClip } from "../core/domain/editor-types";
import text2d from "../core/modules/built-in-objects/text2d/properties";
import { updateModuleProperty } from "../core/modules/module-properties";
import { ModulePropertyFields } from "./inspector/module-property-fields";

const properties = Object.fromEntries(
  Object.entries(text2d.properties).filter(([, property]) => property.control === "button"),
);
export function Text2DFormatting({
  clip,
  onChange,
}: {
  clip: TimelineClip;
  onChange(patch: Partial<TimelineClip>): void;
}) {
  return (
    <ModulePropertyFields
      properties={properties}
      data={clip}
      onChange={(key, value) => {
        const next = updateModuleProperty(clip, properties[key], value);
        const patch = Object.fromEntries(
          Object.entries(next).filter(([field, value]) => value !== clip[field as keyof TimelineClip]),
        );
        onChange(patch);
      }}
    />
  );
}
