import { Tooltip as FluentTooltip } from "@fluentui/react-components";
import type { ReactElement } from "react";

export function Tooltip({ label, children }: { label: string; children: ReactElement }) {
  const props = children.props as { "aria-label"?: string; "aria-labelledby"?: string };
  return (
    <FluentTooltip
      content={label}
      relationship={props["aria-label"] || props["aria-labelledby"] ? "description" : "label"}
      withArrow
    >
      {children}
    </FluentTooltip>
  );
}
