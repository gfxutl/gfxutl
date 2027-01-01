import type { HTMLAttributes } from "react";
import { Badge as FluentBadge } from "@fluentui/react-components";
import { cn } from "../../lib/utils";

export function Badge({ className, ...props }: Omit<HTMLAttributes<HTMLSpanElement>, "color">) {
  return (
    <FluentBadge
      appearance="outline"
      color="informative"
      size="small"
      className={cn("ui-badge", className)}
      {...props}
    />
  );
}
