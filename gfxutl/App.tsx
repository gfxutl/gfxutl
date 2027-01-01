import { CompositePanel } from "./components/composite-panel";
import { PreviewPanel } from "./components/preview-panel";
import { StatusBar } from "./components/status-bar";
import { PanelResizers } from "./components/panel-resizers";
import { EditorContextMenu } from "./components/editor-context-menu";
import { Button } from "./components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  MessageBar,
  MessageBarBody,
} from "@fluentui/react-components";
import { Input } from "./components/ui/fields";

import { shallowEqual, useEditor } from "./core/interface";
import { useEffect } from "react";

import { observeWindowControlsOverlay } from "./core/interface/window-controls-overlay";
import { useI18n } from "./core/i18n";

import { resolvePreviewTabShortcut } from "./core/interface/preview-tab-shortcut";
import { shouldHandleEditorHistoryShortcut } from "./core/interface/editor-history-shortcut";

export function App() {
  const { state, controller } = useEditor(
    (value) => ({
      dialog: value.dialog,
      layout: value.layout,
      notice: value.notice,
      projectDirty: value.projectDirty,
      projectName: value.projectName,
    }),
    shallowEqual,
  );
  const { t } = useI18n();
  useEffect(() => {
    const root = document.getElementById("main");
    if (!root) return;
    root.style.setProperty("--left-w", `${state.layout.leftPanelWidth}px`);
    root.style.setProperty("--right-w", `${state.layout.rightPanelWidth}px`);
    root.style.setProperty("--timeline-h", `${state.layout.timelineHeight}px`);
  }, [state.layout]);
  useEffect(() => {
    const root = document.getElementById("main");
    return root ? observeWindowControlsOverlay(root) : undefined;
  }, []);
  useEffect(() => {
    document.title = `${state.projectDirty ? "• " : ""}${state.projectName} — GfxUtl`;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!state.projectDirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [state.projectDirty, state.projectName]);
  useEffect(() => {
    const controlKeyboard = (event: KeyboardEvent) => {
      if (
        controller.getSnapshot().dialog ||
        (event.target as HTMLElement | null)?.closest("[role='dialog'], [role='alertdialog'], [role='menu']")
      )
        return;
      if (event.ctrlKey && event.metaKey && !event.altKey && !event.shiftKey && /^[1-9]$/.test(event.key)) {
        const snapshot = controller.getSnapshot();
        const previewTabShortcut = resolvePreviewTabShortcut(
          event,
          snapshot.previewClipTabs.filter((id) => snapshot.clips.some((clip) => clip.id === id)),
        );
        if (previewTabShortcut) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) {
            if (previewTabShortcut.kind === "view") controller.setPreviewView(previewTabShortcut.view);
            else controller.setPreviewTab(previewTabShortcut.clipId);
          }
          return;
        }
      }
      const target = event.target as HTMLElement | null;
      const editingText = Boolean(
        target?.closest(
          "input, textarea, select, [role='textbox'], [role='combobox'], [role='listbox'], [contenteditable]:not([contenteditable='false'])",
        ),
      );
      // Playback stays global when clicks leave focus on panel buttons or tabs.
      if (!editingText && event.code === "Space") {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) controller.togglePlayback();
        return;
      }
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        target?.closest(
          "button, [role='tablist'], [role='toolbar'], [role='switch'], [role='checkbox'], [role='radio']",
        ) &&
        [" ", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
      )
        return;
      const historyShortcut = shouldHandleEditorHistoryShortcut(
        target
          ? {
              tagName: target.tagName,
              inputType: target instanceof HTMLInputElement ? target.type : undefined,
              contentEditable: target.isContentEditable,
              insideInspector: Boolean(target.closest(".inspector-panel")),
            }
          : null,
      );
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "z" && historyShortcut) {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) controller.redo();
        else controller.undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "y" && historyShortcut) {
        event.preventDefault();
        event.stopPropagation();
        controller.redo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "a" && !editingText) {
        event.preventDefault();
        event.stopPropagation();
        controller.selectAllClips();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "d" && !editingText) {
        event.preventDefault();
        event.stopPropagation();
        controller.duplicateSelection();
        return;
      }
      if (!editingText && (event.key === "Delete" || event.key === "Backspace")) {
        if (!controller.getSnapshot().selectedClipIds.length && !controller.getSnapshot().selectedClipId) return;
        event.preventDefault();
        event.stopPropagation();
        controller.removeSelection();
        return;
      }
      if (!editingText && !event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "m") {
        event.preventDefault();
        controller.addMarker();
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (editingText) return;
      if (!controller.getSnapshot().selectedClipIds.length && !controller.getSnapshot().selectedClipId) return;
      event.preventDefault();
      event.stopPropagation();
      controller.nudgeSelectedClips(event.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", controlKeyboard, { capture: true });
    return () => window.removeEventListener("keydown", controlKeyboard, { capture: true });
  }, [controller]);
  const dialog = state.dialog;
  const dialogMessage =
    dialog?.kind === "new-project"
      ? t("現在の編集内容を閉じて新規プロジェクトを作成しますか？")
      : dialog?.kind === "rename-marker"
        ? t("マーカー名")
        : "";
  const confirmLabel = dialog?.kind === "new-project" ? t("新規作成") : t("変更");
  return (
    <>
      <PreviewPanel />
      <CompositePanel />
      <StatusBar />
      <PanelResizers />
      <EditorContextMenu />
      {state.notice && (
        <div className="notification-region">
          <MessageBar intent="info" role="status">
            <MessageBarBody>{t(state.notice)}</MessageBarBody>
          </MessageBar>
        </div>
      )}
      <Dialog
        open={Boolean(dialog)}
        onOpenChange={(_, data) => {
          if (!data.open) controller.dismissDialog();
        }}
      >
        <DialogSurface>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              controller.confirmDialog();
            }}
          >
            <DialogBody>
              <DialogTitle>{dialogMessage}</DialogTitle>
              {dialog?.kind === "rename-marker" && (
                <DialogContent>
                  <Input
                    autoFocus
                    aria-label={t("マーカー名")}
                    value={dialog.value}
                    onChange={(event) => controller.updateDialogValue(event.target.value)}
                  />
                </DialogContent>
              )}
              <DialogActions>
                <Button size="sm" variant="ghost" onClick={controller.dismissDialog}>
                  {t("キャンセル")}
                </Button>
                <Button size="sm" type="submit">
                  {confirmLabel}
                </Button>
              </DialogActions>
            </DialogBody>
          </form>
        </DialogSurface>
      </Dialog>
    </>
  );
}
