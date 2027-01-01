import { useEffect, useState } from "react";
import { App } from "./App";
import { createEditorRuntime } from "./core/runtime";
import { EditorProvider } from "./core/interface/editor-provider";

export function EditorRoot() {
  const [runtime] = useState(() => createEditorRuntime());
  useEffect(() => {
    runtime.start();
    // StrictMode immediately reconnects effects. Dispose only a real unmount.
    runtime.controller.retain();
    return () => {
      queueMicrotask(() => runtime.controller.release());
    };
  }, [runtime]);
  return (
    <EditorProvider controller={runtime.controller}>
      <App />
    </EditorProvider>
  );
}
