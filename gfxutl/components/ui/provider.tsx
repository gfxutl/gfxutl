import type { ReactNode } from "react";
import { FluentProvider, webDarkTheme, webLightTheme } from "@fluentui/react-components";
import { useI18n } from "../../core/i18n";

export function UIProvider({ children, light = false }: { children: ReactNode; light?: boolean }) {
  const { locale } = useI18n();
  return <FluentProvider theme={light ? webLightTheme : webDarkTheme} className="app-provider" lang={locale}>
    {children}
  </FluentProvider>;
}
