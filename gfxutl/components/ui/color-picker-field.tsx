import { ColorEditor, ColorPicker } from "@adobe/react-spectrum/ColorPicker";
import { Provider } from "@adobe/react-spectrum/Provider";
import { parseColor, type Color } from "@adobe/react-spectrum/ColorPicker";

import { defaultTheme } from "@adobe/react-spectrum/defaultTheme";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createAnimationFrameBatch } from "../../core/interface/panel-resize-session";
import { useI18n } from "../../core/i18n";

interface ColorPickerFieldProps {
  label: string;
  "aria-label"?: string;
  className?: string;
  value: string;
  onChange: (value: string) => void;
  showValue?: boolean;
}

/** Keep Spectrum's full color state local; publish only the latest RGB value per frame. */
export function ColorPickerField({
  label,
  "aria-label": ariaLabel,
  className = "color-field",
  value,
  onChange,
  showValue = false,
}: ColorPickerFieldProps) {
  const { locale } = useI18n();
  const labelId = useId();
  const [color, setColor] = useState(() => parseColor(value));
  const appliedValue = useRef(color.toString("hex").toLowerCase());
  const updates = useMemo(
    () =>
      createAnimationFrameBatch<{ value: string; apply: (value: string) => void }>(
        (callback) => window.requestAnimationFrame(callback),
        (handle) => window.cancelAnimationFrame(handle),
        (next) => {
          if (next.value === appliedValue.current) return;
          appliedValue.current = next.value;
          next.apply(next.value);
        },
      ),
    [],
  );

  useEffect(() => {
    const incoming = parseColor(value);
    const hex = incoming.toString("hex").toLowerCase();
    // Acknowledging an emitted value must not reset hue or a newer pointer draft.
    if (hex === appliedValue.current) return;
    updates.cancel();
    appliedValue.current = hex;
    setColor(incoming);
  }, [value, updates]);
  useEffect(() => () => updates.flush(), [updates]);

  const changeColor = (next: Color) => {
    setColor(next);
    // Capture the binding that produced this value, even if selection changes.
    updates.schedule({ value: next.toString("hex").toLowerCase(), apply: onChange });
  };
  const flush = () => updates.flush();

  return (
    <div className={className} onPointerUpCapture={flush} onKeyUpCapture={flush} onBlurCapture={flush}>
      <span id={labelId}>{label}</span>
      <Provider
        theme={defaultTheme}
        colorScheme="dark"
        scale="medium"
        locale={locale}
        UNSAFE_className="color-picker-provider"
      >
        <ColorPicker
          aria-label={ariaLabel}
          aria-labelledby={ariaLabel ? undefined : labelId}
          size="S"
          value={color}
          onChange={changeColor}
        >
          <ColorEditor hideAlphaChannel />
        </ColorPicker>
      </Provider>
      {showValue && <code>{color.toString("hex").toLowerCase()}</code>}
    </div>
  );
}
