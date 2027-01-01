import React, { lazy, Suspense } from "react";
const AboutPage = lazy(() => import("./components/about-page").then((module) => ({ default: module.AboutPage })));
const EditorRoot = lazy(() => import("./EditorRoot").then((module) => ({ default: module.EditorRoot })));
import { I18nProvider } from "./core/i18n";
import { UIProvider } from "./components/ui/provider";

import ReactDOM from "react-dom/client";

import "./styles.css";
import "./about-page.css";

const aboutRoute = window.location.pathname === "/about" || window.location.pathname === "/about/";
if (aboutRoute) {
  document.body.classList.add("about-route");
  document.title = "GfxUtlのお部屋";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#efffef");
  document
    .querySelector('meta[name="viewport"]')
    ?.setAttribute(
      "content",
      "width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no",
    );
}

ReactDOM.createRoot(document.getElementById("main")!).render(
  <React.StrictMode>
    <I18nProvider>
      <UIProvider light={aboutRoute}>
        <Suspense fallback={null}>{aboutRoute ? <AboutPage /> : <EditorRoot />}</Suspense>
      </UIProvider>
    </I18nProvider>
  </React.StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js", { scope: "/" });
  });
}
