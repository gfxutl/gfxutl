import { readModuleManifest } from "../modules/module-validation";
import { normalizePluginPath, resolveRendererPluginEntry } from "./plugin-package";
import type { GitHubPluginSource, RendererPluginPackage } from "./plugin-types";

const CDN = "https://cdn.jsdelivr.net";
const EXTENSIONS = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "json"];
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
const MAX_FILES = 4096;

type Manifest = Record<string, unknown>;
type PackageContext = { base: string; manifest: Manifest };
type FetchOptions = { fetch?: typeof fetch; signal?: AbortSignal };

function encodedPath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function resolveGitHubPluginSource(input: string, ref = "", path = ""): GitHubPluginSource {
  let repository = input.trim();
  let inferredRef = "";
  let inferredPath = "";
  if (/^https?:\/\//i.test(repository)) {
    const url = new URL(repository);
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (url.protocol !== "https:" || url.username || url.password || url.port)
      throw new Error("GitHubまたはjsDelivrのHTTPS URLを指定してください");
    if (url.hostname === "github.com" || url.hostname === "www.github.com") {
      repository = parts.slice(0, 2).join("/");
      if (parts.length > 2) {
        if (!["tree", "blob"].includes(parts[2]) || !parts[3])
          throw new Error("GitHubのリポジトリまたはディレクトリURLを指定してください");
        const explicit = ref.trim().split("/");
        const matched = ref.trim() && explicit.every((part, index) => part === parts[index + 3]);
        inferredRef = matched ? ref.trim() : parts[3];
        inferredPath = parts.slice(3 + (matched ? explicit.length : 1)).join("/");
      }
    } else if (url.hostname === "cdn.jsdelivr.net" && parts[0] === "gh") {
      const [name, version] = (parts[2] ?? "").split("@");
      repository = `${parts[1] ?? ""}/${name}`;
      inferredRef = version ?? "";
      inferredPath = parts.slice(3).join("/");
    } else throw new Error("GitHubまたはjsDelivrのGitHub URLを指定してください");
  } else {
    const at = repository.indexOf("@");
    if (at >= 0) {
      inferredRef = repository.slice(at + 1);
      repository = repository.slice(0, at);
    }
  }
  repository = repository.replace(/\.git\/?$/, "").replace(/\/$/, "");
  if (!/^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(repository) || repository.endsWith("/.") || repository.endsWith("/.."))
    throw new Error("リポジトリは owner/repository の形式で指定してください");
  const version = ref.trim() || inferredRef || "latest";
  if (!/^[\p{L}\p{N}_./+-]+$/u.test(version) || version.includes(".."))
    throw new Error("ブランチ・タグ・コミットの指定が正しくありません");
  const directory = normalizePluginPath((path.trim() || inferredPath).replace(/(^|\/)package\.json$/, ""));
  if (/[?#\u0000]/.test(directory)) throw new Error("モジュールのディレクトリ指定が正しくありません");
  return { kind: "github", repository, ref: version, path: directory };
}

export function githubPluginBaseUrl(source: GitHubPluginSource) {
  return `${CDN}/gh/${source.repository}@${encodeURIComponent(source.ref)}/${source.path ? `${encodedPath(source.path)}/` : ""}`;
}

export function githubPluginId(source: GitHubPluginSource) {
  return `github:${source.repository.toLowerCase()}@${source.ref}${source.path ? `/${source.path}` : ""}`;
}

function conditionalExport(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return undefined;
  for (const candidate of Array.isArray(value)
    ? value
    : ["browser", "import", "module", "default"].map((key) => (value as Manifest)[key])) {
    const resolved = conditionalExport(candidate);
    if (resolved) return resolved;
  }
  return undefined;
}

function packageEntry(manifest: Manifest, subpath: string) {
  if (!subpath) return resolveRendererPluginEntry(manifest);
  const exports = manifest.exports;
  if (exports && typeof exports === "object" && !Array.isArray(exports)) {
    const key = `./${subpath}`;
    const direct = conditionalExport((exports as Manifest)[key]);
    if (direct) return normalizePluginPath(direct);
    for (const [pattern, target] of Object.entries(exports)) {
      const star = pattern.indexOf("*");
      if (star < 0 || !key.startsWith(pattern.slice(0, star)) || !key.endsWith(pattern.slice(star + 1))) continue;
      const resolved = conditionalExport(target);
      if (resolved)
        return normalizePluginPath(resolved.replaceAll("*", key.slice(star, key.length - (pattern.length - star - 1))));
    }
  }
  return normalizePluginPath(subpath);
}

/** Fetches package files on demand, then supplies them to Rolldown as local modules. */
export class JsDelivrPluginResolver {
  private requests = new Map<string, Promise<string | undefined>>();
  private contexts = new Map<string, PackageContext>();
  private packages = new Map<string, Promise<PackageContext>>();
  private totalBytes = 0;
  private fileCount = 0;
  private root?: PackageContext;
  private fetcher: typeof fetch;

  constructor(
    readonly source: GitHubPluginSource,
    private options: FetchOptions = {},
    initialFiles: RendererPluginPackage["files"] = [],
  ) {
    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
    const base = githubPluginBaseUrl(source);
    for (const file of initialFiles) {
      const url = new URL(encodedPath(file.path), base).href;
      this.requests.set(url, Promise.resolve(file.source));
      this.totalBytes += new TextEncoder().encode(file.source).byteLength;
      this.fileCount++;
    }
  }

  get moduleCount() {
    return this.fileCount;
  }

  async readPackage(): Promise<RendererPluginPackage> {
    const root = await this.rootContext();
    const entryUrl = await this.resolveFile(resolveRendererPluginEntry(root.manifest), root);
    if (!entryUrl) throw new Error("GitHub上にモジュールのエントリーポイントが見つかりません");
    const entry = decodeURIComponent(entryUrl.slice(root.base.length));
    return {
      id: githubPluginId(this.source),
      name:
        typeof root.manifest.name === "string" && root.manifest.name.trim()
          ? root.manifest.name.trim()
          : this.source.repository,
      version: typeof root.manifest.version === "string" ? root.manifest.version : undefined,
      entry,
      manifest: readModuleManifest(root.manifest.gfxutl),
      source: this.source,
      files: [
        { path: "package.json", source: (await this.text(`${root.base}package.json`))! },
        { path: entry, source: (await this.text(entryUrl))! },
      ],
    };
  }

  async resolve(specifier: string, importer?: string): Promise<string> {
    const context = importer ? this.contexts.get(importer) : await this.rootContext();
    if (!context) throw new Error(`モジュールのimport元を解決できません: ${importer}`);
    let target = context;
    let path: string;
    if (!importer || specifier.startsWith(".") || specifier.startsWith("/")) {
      const parent =
        importer && !specifier.startsWith("/")
          ? decodeURIComponent(importer.slice(context.base.length)).replace(/[^/]+$/, "")
          : "";
      path = normalizePluginPath(`${parent}${specifier.replace(/^\//, "")}`);
    } else {
      const parts = specifier.split("/");
      const name = parts.splice(0, specifier.startsWith("@") ? 2 : 1).join("/");
      if (!/^(?:@[a-z\d_.-]+\/)?[a-z\d_.-]+$/i.test(name)) throw new Error(`対応していないimportです: ${specifier}`);
      if (name !== context.manifest.name) {
        const dependencies = {
          ...(context.manifest.peerDependencies as Manifest),
          ...(context.manifest.optionalDependencies as Manifest),
          ...(context.manifest.dependencies as Manifest),
        };
        const version = dependencies[name];
        if (typeof version !== "string" || !/^[a-z\d*~^<>=| .+-]+$/i.test(version))
          throw new Error(`依存パッケージ ${name} のバージョンを package.json に宣言してください`);
        target = await this.npmContext(name, version);
      }
      path = packageEntry(target.manifest, parts.join("/"));
    }
    const resolved = await this.resolveFile(path, target);
    if (!resolved) throw new Error(`モジュール内で解決できないimportです: ${specifier}`);
    return resolved;
  }

  async load(url: string) {
    if (!this.contexts.has(url)) return null;
    const contents = await this.text(url);
    if (contents === undefined) throw new Error(`モジュールのファイルを取得できません: ${url}`);
    return url.endsWith(".json")
      ? { code: `export default ${JSON.stringify(JSON.parse(contents))};`, moduleType: "js" as const }
      : contents;
  }

  private async rootContext() {
    if (this.root) return this.root;
    const base = githubPluginBaseUrl(this.source);
    const contents = await this.text(`${base}package.json`);
    if (contents === undefined) throw new Error("指定したGitHubディレクトリに package.json がありません");
    const manifest = this.parseManifest(contents);
    return (this.root = { base, manifest });
  }

  private async npmContext(name: string, version: string) {
    const key = `${name}@${version}`;
    let pending = this.packages.get(key);
    if (!pending) {
      pending = (async () => {
        const url = `${CDN}/npm/${name}@${encodeURIComponent(version)}/package.json`;
        const contents = await this.text(url);
        if (contents === undefined) throw new Error(`依存パッケージ ${key} が見つかりません`);
        const manifest = this.parseManifest(contents);
        if (typeof manifest.version !== "string" || !/^[a-z\d.+-]+$/i.test(manifest.version))
          throw new Error(`依存パッケージ ${name} のバージョンを解決できません`);
        const base = `${CDN}/npm/${name}@${encodeURIComponent(manifest.version)}/`;
        this.requests.set(`${base}package.json`, Promise.resolve(contents));
        return { base, manifest };
      })();
      this.packages.set(key, pending);
    }
    return pending;
  }

  private async resolveFile(path: string, context: PackageContext) {
    const normalized = normalizePluginPath(path);
    const extension = normalized.split(".").pop() ?? "";
    const candidates = EXTENSIONS.includes(extension)
      ? [normalized]
      : [
          normalized,
          ...EXTENSIONS.map((ext) => `${normalized}.${ext}`),
          ...EXTENSIONS.map((ext) => `${normalized}/index.${ext}`),
        ];
    for (const candidate of candidates) {
      if (!EXTENSIONS.includes(candidate.split(".").pop() ?? "")) continue;
      const url = new URL(encodedPath(candidate), context.base).href;
      if ((await this.text(url)) === undefined) continue;
      this.contexts.set(url, context);
      return url;
    }
    return undefined;
  }

  private parseManifest(contents: string): Manifest {
    const value: unknown = JSON.parse(contents);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("package.json を解析できません");
    return value as Manifest;
  }

  private text(url: string): Promise<string | undefined> {
    let pending = this.requests.get(url);
    if (!pending) {
      pending = this.download(url);
      this.requests.set(url, pending);
    }
    return pending;
  }

  private async download(url: string) {
    this.options.signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(20_000);
    const signal = this.options.signal ? AbortSignal.any([this.options.signal, timeout]) : timeout;
    const response = await this.fetcher(url, { credentials: "omit", signal });
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`jsDelivrから取得できませんでした（HTTP ${response.status}）: ${url}`);
    const reader = response.body?.getReader();
    let bytes = 0;
    let contents = "";
    if (reader) {
      const decoder = new TextDecoder();
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > MAX_FILE_BYTES) {
            await reader.cancel();
            throw new Error("モジュールのファイル上限（4 MiB）を超えています");
          }
          contents += decoder.decode(chunk.value, { stream: true });
        }
        contents += decoder.decode();
      } finally {
        reader.releaseLock();
      }
    } else {
      contents = await response.text();
      bytes = new TextEncoder().encode(contents).byteLength;
    }
    if (bytes > MAX_FILE_BYTES) throw new Error("モジュールのファイル上限（4 MiB）を超えています");
    this.totalBytes += bytes;
    if (this.totalBytes > MAX_PACKAGE_BYTES) throw new Error("モジュールが読込上限（64 MiB）を超えています");
    if (++this.fileCount > MAX_FILES) throw new Error("モジュールのモジュール数が上限（4096）を超えています");
    return contents;
  }
}

export async function readGitHubRendererPluginPackage(source: GitHubPluginSource, options: FetchOptions = {}) {
  return new JsDelivrPluginResolver(source, options).readPackage();
}

export { JsDelivrPluginResolver as JsDelivrModuleResolver, readGitHubRendererPluginPackage as readGitHubModulePackage };
