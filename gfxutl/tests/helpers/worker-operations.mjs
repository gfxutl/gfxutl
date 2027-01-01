import { createModuleLoader } from "./module-loader.mjs";

export async function loadWorkerOperations() {
  const loader = await createModuleLoader();
  const operations = await loader.import("/core/engine/worker-operations.ts");
  const { workerDefaults } = await loader.import("/core/engine/worker-defaults.ts");
  const timeline = await loader.import("/core/engine/timeline-evaluation.ts");
  const dsp = await loader.import("/core/engine/export-audio-dsp.ts");
  const shared = await loader.import("/core/domain/keyframe-interpolation.ts");
  return {
    loader,
    bind(names, context) {
      const defaults = Object.create(workerDefaults);
      for (const name of [
        "VideoFrame",
        "ImageData",
        "performance",
        "OffscreenCanvas",
        "VideoEncoder",
        "VideoDecoder",
        "EncodedVideoChunk",
        "createImageBitmap",
      ])
        Object.defineProperty(defaults, name, { value: globalThis[name], writable: true, configurable: true });
      Object.setPrototypeOf(context, defaults);
      for (const name of names) {
        if (operations[name]) context[name] = (...args) => operations[name](context, ...args);
        else if (timeline[name] || dsp[name] || shared[name])
          context[name] = timeline[name] || dsp[name] || shared[name];
        else throw new Error(`Unknown worker operation: ${name}`);
      }
      return context;
    },
  };
}
