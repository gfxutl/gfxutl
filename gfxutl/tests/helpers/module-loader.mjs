import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

export async function createModuleLoader() {
  const cacheDir = await mkdtemp(join(tmpdir(), "gfxutl-modules-"));
  const server = await createServer({
    root: new URL("../..", import.meta.url).pathname,
    configFile: false,
    cacheDir,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
  });
  return {
    import: (path) => server.ssrLoadModule(path),
    async close() {
      await server.close();
      await rm(cacheDir, { recursive: true, force: true });
    },
  };
}
