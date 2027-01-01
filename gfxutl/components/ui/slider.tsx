import { Slider as FluentSlider } from "@fluentui/react-components";
import { type SliderProps } from "@fluentui/react-components";
import { cn } from "../../lib/utils";

export function Slider({ className, ...props }: SliderProps) {
  return <FluentSlider size="small" className={cn("ui-slider", className)} {...props} />;
}
