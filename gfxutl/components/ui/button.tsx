import { Button as FluentButton } from "@fluentui/react-components";
import * as React from "react";

import { cn } from "../../lib/utils";

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "ghost" | "outline" | "destructive";
  size?: "default" | "sm" | "icon";
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "default", type = "button", ...props }, ref) => (
    <FluentButton
      ref={ref}
      type={type}
      appearance={
        variant === "default" || variant === "destructive" ? "primary" : variant === "ghost" ? "subtle" : "outline"
      }
      size="small"
      className={cn("ui-button", `ui-button--${variant}`, `ui-button--${size}`, className)}
      {...props}
    />
  ),
);
Button.displayName = "Button";
