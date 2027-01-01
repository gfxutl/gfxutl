import { FluentProvider } from "@fluentui/react-components";
import type { ReactNode } from "react";
import { createDarkTheme, createLightTheme, type BrandVariants, type Theme } from "@fluentui/react-components";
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
const darkTheme: Theme = {
  ...createDarkTheme(whiteBrand),
  ...whiteAccent,
  colorNeutralBackground1: "#080808",
  colorNeutralBackground1Hover: "#181818",
  colorNeutralBackground1Pressed: "#040404",
  colorNeutralBackground1Selected: "#202020",
  colorNeutralBackground2: "#101010",
  colorNeutralBackground2Hover: "#1c1c1c",
  colorNeutralBackground2Pressed: "#080808",
  colorNeutralBackground2Selected: "#181818",
  colorNeutralBackground3: "#000000",
  colorNeutralBackground3Hover: "#101010",
  colorNeutralBackground3Pressed: "#000000",
  colorNeutralBackground3Selected: "#181818",
  colorNeutralBackground4: "#030303",
  colorNeutralBackground4Hover: "#141414",
  colorNeutralBackground4Pressed: "#000000",
  colorNeutralBackground4Selected: "#181818",
  colorNeutralBackground5: "#000000",
  colorNeutralBackground5Hover: "#101010",
  colorNeutralBackground5Pressed: "#000000",
  colorNeutralBackground5Selected: "#141414",
  colorNeutralBackground6: "#141414",
  colorNeutralBackground8: "#080808",
  colorNeutralBackgroundStatic: "#141414",
  colorNeutralBackgroundDisabled: "#080808",
  colorNeutralBackgroundDisabled2: "#101010",
  colorNeutralBackgroundAlpha: "rgba(0, 0, 0, 0.5)",
  colorNeutralBackgroundAlpha2: "rgba(0, 0, 0, 0.7)",
  colorSubtleBackgroundHover: "#181818",
  colorSubtleBackgroundPressed: "#101010",
  colorSubtleBackgroundSelected: "#202020",
  colorBrandBackground2: "#181818",
  colorBrandBackground2Hover: "#222222",
  colorBrandBackground2Pressed: "#101010",
  colorNeutralStroke2: "#282828",
  colorNeutralStroke3: "#1c1c1c",
};
const lightTheme: Theme = { ...createLightTheme(whiteBrand), ...whiteAccent };

export function UIProvider({ children, light = false }: { children: ReactNode; light?: boolean }) {
  const { locale } = useI18n();
  return (
    <FluentProvider theme={light ? lightTheme : darkTheme} className="app-provider" lang={locale}>
      {children}
    </FluentProvider>
  );
}
