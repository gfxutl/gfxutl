import {
  Checkbox as FluentCheckbox,
  Input as FluentInput,
  Select as FluentSelect,
  Textarea as FluentTextarea,
} from "@fluentui/react-components";
import { forwardRef } from "react";
import { type CheckboxProps, type InputProps, type SelectProps, type TextareaProps } from "@fluentui/react-components";
import { cn } from "../../lib/utils";

// Keep refs on the native controls for focus, selection, and editor shortcuts.
type EditorInputProps = Omit<InputProps, "value" | "defaultValue"> & {
  value?: string | number;
  defaultValue?: string | number;
};

export const Input = forwardRef<HTMLInputElement, EditorInputProps>(function Input(
  { className, value, defaultValue, ...props },
  ref,
) {
  return (
    <FluentInput
      ref={ref}
      size="small"
      className={cn("ui-input", className)}
      value={value === undefined ? undefined : String(value)}
      defaultValue={defaultValue === undefined ? undefined : String(defaultValue)}
      {...props}
    />
  );
});

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ className, ...props }, ref) {
  return <FluentSelect ref={ref} size="small" className={cn("ui-select", className)} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ className, ...props }, ref) {
  return (
    <FluentTextarea ref={ref} size="small" resize="vertical" className={cn("ui-textarea", className)} {...props} />
  );
});

export function Checkbox({ className, ...props }: CheckboxProps) {
  return <FluentCheckbox size="medium" className={cn("ui-checkbox", className)} {...props} />;
}
