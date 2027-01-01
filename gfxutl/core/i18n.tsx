import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { interpolate, translate, getCurrentLocale, setCurrentLocale, type Locale, type Values } from "./i18n/locale";
export { translate, translateCurrent } from "./i18n/locale";
export type { Locale } from "./i18n/locale";

type I18nValue = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, values?: Values) => string;
};

const I18nContext = createContext<I18nValue>({
  locale: "ja",
  setLocale: () => {},
  t: (key, values) => interpolate(key, values),
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(getCurrentLocale);
  setCurrentLocale(locale);
  const setLocale = (next: Locale) => {
    setCurrentLocale(next);
    setLocaleState(next);
    try {
      localStorage.setItem("gfxutl:locale", next);
    } catch {
      /* Storage may be unavailable. */
    }
  };
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const value = useMemo<I18nValue>(
    () => ({
      locale,
      setLocale,
      t: (key, values) => translate(locale, key, values),
    }),
    [locale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
