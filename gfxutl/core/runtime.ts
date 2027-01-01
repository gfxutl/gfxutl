import { EditorController } from "./interface/editor-controller";

/** Composition root: constructing/importing UI modules never starts the editor. */
export function createEditorRuntime(
  workerFactory = () =>
    new Worker(new URL("./engine/media.worker.ts", import.meta.url), {
      type: "module",
      name: "gfxutl-media-graphics",
    }),
) {
  const controller = new EditorController(workerFactory);
  return {
    controller,
    start: () => controller.start(),
    dispose: () => controller.dispose(),
  };
}
