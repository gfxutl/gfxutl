import { createContext, useContext, type ReactNode } from "react";
import type { EditorController } from "./editor-controller";

const EditorContext = createContext<EditorController | null>(null);

export function EditorProvider({ controller, children }: { controller: EditorController; children: ReactNode }) {
  return <EditorContext.Provider value={controller}>{children}</EditorContext.Provider>;
}

export function useEditorController() {
  const controller = useContext(EditorContext);
  if (!controller) throw new Error("EditorProvider is required");
  return controller;
}
