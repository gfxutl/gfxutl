import type { ReactNode } from "react";
import {
  FluentProvider,
  createDarkTheme,
  createLightTheme,
  type BrandVariants,
  type Theme,
} from "@fluentui/react-components";
import { useI18n } from "../../core/i18n";

const whiteBrand: BrandVariants = {
  10: "#111111",
  20: "#222222",
  30: "#333333",
  40: "#cccccc",
  50: "#dddddd",
  60: "#e5e5e5",
  70: "#f5f5f5",
  80: "#ffffff",
  90: "#ffffff",
  100: "#ffffff",
  110: "#ffffff",
  120: "#ffffff",
  130: "#ffffff",
  140: "#ffffff",
  150: "#ffffff",
  160: "#ffffff",
};

// Keep white brand fills readable and give hover/pressed states neutral feedback.
const whiteAccent: Partial<Theme> = {
  colorBrandBackground: "#ffffff",
  colorBrandBackgroundHover: "#f5f5f5",
  colorBrandBackgroundPressed: "#cccccc",
  colorBrandBackgroundSelected: "#e5e5e5",
  colorCompoundBrandBackgroundHover: "#f5f5f5",
  colorCompoundBrandBackgroundPressed: "#e5e5e5",
  colorNeutralForegroundOnBrand: "#111111",
};
const darkTheme: Theme = { ...createDarkTheme(whiteBrand), ...whiteAccent };
const lightTheme: Theme = { ...createLightTheme(whiteBrand), ...whiteAccent };

export function UIProvider({ children, light = false }: { children: ReactNode; light?: boolean }) {
  const { locale } = useI18n();
  return (
    <FluentProvider theme={light ? lightTheme : darkTheme} className="app-provider" lang={locale}>
      {children}
    </FluentProvider>
  );
}
