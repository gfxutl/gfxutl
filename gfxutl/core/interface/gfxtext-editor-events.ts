import type { GfxTextDocument } from "../domain/gfxtext-document";
export const OPEN_GFX_TEXT_EVENT = "gfxutl:open-gfx-text";
export interface GfxTextEditorEntry {
  id: string;
  name: string;
  path: string;
  document: GfxTextDocument;
  handle?: FileSystemFileHandle;
}

export function openGfxTextEditor(entry: GfxTextEditorEntry) {
  window.dispatchEvent(new CustomEvent<GfxTextEditorEntry>(OPEN_GFX_TEXT_EVENT, { detail: entry }));
}
