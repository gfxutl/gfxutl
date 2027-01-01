import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { EditorController } from "../../core/interface/editor-controller";
import { observePreviewViewport } from "../../core/interface/preview-viewport";
import { useI18n } from "../../core/i18n";

export function usePreviewPopout(
  controller: EditorController,
  panelRef: RefObject<HTMLElement | null>,
  compositionAspect: number,
) {
  const { t } = useI18n();
  const popoutRef = useRef<Window | null>(null);
  const popoutViewportRef = useRef<ReturnType<typeof observePreviewViewport> | null>(null);
  const [poppedOut, setPoppedOut] = useState(false);
  const [surfaceKey, setSurfaceKey] = useState(0);
  const returnFromPopout = useCallback(() => {
    popoutViewportRef.current?.disconnect();
    popoutViewportRef.current = null;
    popoutRef.current = null;
    setPoppedOut(false);
    setSurfaceKey((value) => value + 1);
  }, []);

  const popOutPreview = useCallback(() => {
    const popup = window.open("", "gfxutl-preview", "popup=yes,width=960,height=600");
    if (!popup) return;
    popup.document.title = t("GfxUtl プレビュー");
    popup.document.body.innerHTML = `<main><canvas></canvas><button type="button"></button></main>`;
    const style = popup.document.createElement("style");
    style.textContent =
      "html,body,main{margin:0;width:100%;height:100%;overflow:hidden;background:#000}main{display:grid;place-items:center}canvas{display:block;width:min(100vw,calc(100vh * var(--preview-aspect-ratio)));height:min(100vh,calc(100vw * var(--preview-aspect-inverse)))}button{position:fixed;right:12px;top:12px;border:1px solid #777;background:#080808;color:#fff;padding:8px 12px;border-radius:4px;cursor:pointer}";
    popup.document.head.append(style);
    popup.document.documentElement.style.setProperty("--preview-aspect-ratio", String(compositionAspect));
    popup.document.documentElement.style.setProperty("--preview-aspect-inverse", String(1 / compositionAspect));
    const popupCanvas = popup.document.querySelector("canvas") as HTMLCanvasElement | null;
    const returnButton = popup.document.querySelector("button") as HTMLButtonElement | null;
    if (!popupCanvas || !returnButton) {
      popup.close();
      return;
    }
    returnButton.textContent = t("GfxUtlへ戻す");
    returnButton.setAttribute("aria-label", t("プレビューを戻す"));
    popoutRef.current = popup;
    setPoppedOut(true);
    const resizePopup = () => {
      const next = viewport.measure();
      controller.resizePreview(next.width, next.height, next.dpr);
    };
    const viewport = observePreviewViewport(popupCanvas, popup, resizePopup);
    popoutViewportRef.current = viewport;
    const initial = viewport.measure();
    controller.connectPreview(popupCanvas, initial.width, initial.height, initial.dpr);
    returnButton.addEventListener("click", () => popup.close());
    popup.addEventListener("beforeunload", returnFromPopout, { once: true });
  }, [controller, compositionAspect, t, returnFromPopout]);

  useEffect(() => {
    const handlePreviewAction = (event: Event) => {
      const action = (event as CustomEvent<"popout" | "fullscreen">).detail;
      if (action === "popout") {
        if (!poppedOut) popOutPreview();
      } else if (action === "fullscreen") {
        void panelRef.current?.requestFullscreen();
      }
    };
    window.addEventListener("gfxutl:preview-action", handlePreviewAction);
    return () => window.removeEventListener("gfxutl:preview-action", handlePreviewAction);
  }, [poppedOut, popOutPreview, panelRef]);

  useEffect(() => {
    const popup = popoutRef.current;
    if (!poppedOut || !popup || popup.closed) return;
    popup.document.documentElement.style.setProperty("--preview-aspect-ratio", String(compositionAspect));
    popup.document.documentElement.style.setProperty("--preview-aspect-inverse", String(1 / compositionAspect));
  }, [poppedOut, compositionAspect]);

  useEffect(
    () => () => {
      popoutViewportRef.current?.disconnect();
      const popup = popoutRef.current;
      popup?.removeEventListener("beforeunload", returnFromPopout);
      if (popup && !popup.closed) popup.close();
    },
    [returnFromPopout],
  );
  return { poppedOut, surfaceKey, closePopout: () => popoutRef.current?.close() };
}
