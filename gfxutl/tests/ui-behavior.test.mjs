import { readStyles } from "./helpers/styles.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Window } from "happy-dom";

let window;
let server;
let cacheDir;
let root;
let React;
let fields;
let Button;
let Slider;
let UIProvider;
let Portal;
const originalGlobals = new Map();

before(async () => {
  window = new Window({ url: "http://localhost/" });
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    localStorage: window.localStorage,
    CSS: window.CSS,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const key of [
    "HTMLElement",
    "Element",
    "Node",
    "NodeFilter",
    "Document",
    "DOMRect",
    "HTMLInputElement",
    "HTMLButtonElement",
    "HTMLTextAreaElement",
    "HTMLSelectElement",
    "HTMLAnchorElement",
    "SVGElement",
    "ShadowRoot",
    "MutationObserver",
    "ResizeObserver",
    "IntersectionObserver",
    "KeyboardEvent",
    "MouseEvent",
    "Event",
    "CustomEvent",
    "InputEvent",
    "FocusEvent",
  ])
    globals[key] = window[key];
  for (const key of ["requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle"])
    globals[key] = window[key].bind(window);
  for (const [key, value] of Object.entries(globals)) {
    originalGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  React = await import("react");
  const { createRoot } = await import("react-dom/client");
  ({ Portal } = await import("@fluentui/react-components"));
  const { createServer } = await import("vite");
  // Never let a test optimizer replace the running development server's cache.
  cacheDir = await mkdtemp(join(tmpdir(), "gfxutl-ui-test-"));
  server = await createServer({
    configFile: false,
    cacheDir,
    server: { middlewareMode: true, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    ssr: { noExternal: ["@adobe/react-spectrum", /^@spectrum-icons\//] },
    appType: "custom",
    logLevel: "error",
  });
  fields = await server.ssrLoadModule("/components/ui/fields.tsx");
  ({ Button } = await server.ssrLoadModule("/components/ui/button.tsx"));
  ({ Slider } = await server.ssrLoadModule("/components/ui/slider.tsx"));
  ({ UIProvider } = await server.ssrLoadModule("/components/ui/provider.tsx"));
  const style = window.document.createElement("style");
  style.textContent = (await readStyles()).replace(/^@import[^;]+;/gm, "");
  window.document.head.append(style);
  // Happy DOM ANDs comma-separated queries; equivalent individual rules model browser OR semantics.
  const sheet = style.sheet;
  for (let index = sheet.cssRules.length - 1; index >= 0; index--) {
    const rule = sheet.cssRules[index];
    if (rule.type !== 4 || !rule.conditionText.includes(",")) continue;
    const body = rule.cssText.slice(rule.cssText.indexOf("{"));
    const queries = rule.conditionText.split(",");
    sheet.deleteRule(index);
    for (const query of queries) sheet.insertRule(`@media ${query} ${body}`, index);
  }
  const main = window.document.createElement("div");
  main.id = "main";
  window.document.body.append(main);
  root = createRoot(main);
});

after(async () => {
  if (root) await React.act(async () => root.unmount());
  await server?.close();
  await window?.happyDOM.abort();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  for (const [key, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

async function render(children) {
  await React.act(async () => root.render(React.createElement(UIProvider, null, children)));
}

async function inputValue(element, value) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set;
  await React.act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

test("recording controls validate exact values and retain settings when hidden", async () => {
  window.localStorage.removeItem("gfxutl:recording-settings:v1");
  const { RecordingPanel } = await server.ssrLoadModule("/components/recording-panel.tsx");
  const props = {
    active: true,
    directoryName: "/media",
    onChooseDirectory: async () => {},
    createDestination: async () => {
      throw new Error("must not record in settings test");
    },
    onRecordingChange: () => {},
  };
  await render(React.createElement(RecordingPanel, props));
  const panel = () => window.document.querySelector(".recording-panel");
  const field = (label) =>
    [...panel().querySelectorAll("label.recording-field")]
      .find((element) => element.firstElementChild.textContent === label)
      ?.querySelector("input, select");
  assert.equal(field("出力フレームレート").value, "60");
  assert.equal(field("映像ビットレート").value, "12");
  await inputValue(field("出力フレームレート"), "0");
  assert.match(panel().querySelector('[role="alert"]').textContent, /1〜120/);
  assert.equal(panel().querySelector(".recording-submit").disabled, true);
  await inputValue(field("出力フレームレート"), "120");
  await inputValue(field("映像ビットレート"), "18.5");
  assert.equal(panel().querySelector(".recording-submit").disabled, false);
  await render(React.createElement(RecordingPanel, { ...props, active: false }));
  assert.equal(panel().hidden, true);
  await render(React.createElement(RecordingPanel, props));
  assert.equal(field("出力フレームレート").value, "120");
  assert.equal(field("映像ビットレート").value, "18.5");
  assert.equal(JSON.parse(window.localStorage.getItem("gfxutl:recording-settings:v1")).videoBitrate, 18_500_000);
  const button = [...panel().querySelectorAll(".recording-presets button")].find(
    (element) => element.textContent === "59.94",
  );
  await React.act(async () => button.click());
  assert.equal(Number(field("出力フレームレート").value), 60000 / 1001);
  const checkbox = (label) =>
    [...panel().querySelectorAll(".ui-checkbox")]
      .find((element) => element.textContent.includes(label))
      .querySelector("input");
  await React.act(async () => checkbox("画面を収録").click());
  assert.match(panel().querySelector('[role="alert"]').textContent, /画面またはマイク/);
  assert.equal(checkbox("共有元の音声").disabled, true);
  await React.act(async () => checkbox("マイクを収録").click());
  assert.equal(panel().querySelector(".recording-submit").disabled, false);
  assert.equal(field("出力フレームレート").closest("fieldset").disabled, true);
  assert.equal(field("サンプルレート").closest("fieldset").disabled, false);
  await render(null);
  window.localStorage.removeItem("gfxutl:recording-settings:v1");
});

test("recording format selection updates codecs, persists MP4 and restores WebM-compatible choices", async () => {
  window.localStorage.removeItem("gfxutl:recording-settings:v1");
  const { RecordingPanel } = await server.ssrLoadModule("/components/recording-panel.tsx");
  const props = {
    active: true,
    directoryName: "/media",
    onChooseDirectory: async () => {},
    createDestination: async () => {
      throw new Error("must not record in format test");
    },
    onRecordingChange: () => {},
  };
  const field = (label) =>
    [...window.document.querySelectorAll("label.recording-field")].find(
      (element) => element.firstElementChild.textContent === label,
    );
  const select = async (label, value) => {
    await React.act(async () => {
      const element = field(label).querySelector("select");
      element.value = value;
      element.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
  };
  try {
    await render(React.createElement(RecordingPanel, props));
    assert.equal(field("収録形式").querySelector("select").value, "webm");
    assert.deepEqual(
      [...field("映像コーデック").querySelectorAll("option")].map((option) => option.value),
      ["vp9", "vp8", "av1"],
    );
    await select("収録形式", "mp4");
    assert.equal(field("映像コーデック").querySelector("select").value, "avc");
    assert.deepEqual(
      [...field("映像コーデック").querySelectorAll("option")].map((option) => option.value),
      ["avc", "hevc", "av1"],
    );
    assert.match(field("音声コーデック").textContent, /AAC/);
    assert.equal(window.document.querySelector(".recording-heading > span").textContent, "MP4");
    await select("映像コーデック", "hevc");
    await render(null);
    await render(React.createElement(RecordingPanel, props));
    assert.equal(field("収録形式").querySelector("select").value, "mp4");
    assert.equal(field("映像コーデック").querySelector("select").value, "hevc");
    await select("収録形式", "webm");
    assert.equal(field("映像コーデック").querySelector("select").value, "vp9");
    assert.match(field("音声コーデック").textContent, /Opus/);
    await select("映像コーデック", "av1");
    await select("収録形式", "mp4");
    assert.equal(field("映像コーデック").querySelector("select").value, "av1");
    assert.equal(JSON.parse(window.localStorage.getItem("gfxutl:recording-settings:v1")).format, "mp4");
  } finally {
    await render(null);
    window.localStorage.removeItem("gfxutl:recording-settings:v1");
  }
});

test("recording permission preparation survives media tab changes and disables mutable settings", async () => {
  const { RecordingPanel } = await server.ssrLoadModule("/components/recording-panel.tsx");
  const descriptor = Object.getOwnPropertyDescriptor(window.navigator, "mediaDevices");
  let rejectPermission;
  const changes = [];
  const devices = {
    enumerateDevices: async () => [],
    getDisplayMedia: () =>
      new Promise((_resolve, reject) => {
        rejectPermission = reject;
      }),
  };
  Object.defineProperty(window.navigator, "mediaDevices", { configurable: true, value: devices });
  const props = {
    active: true,
    directoryName: "/media",
    onChooseDirectory: async () => {},
    createDestination: async () => {
      throw new Error("permission was canceled");
    },
    onRecordingChange: (busy) => changes.push(busy),
  };
  try {
    await render(React.createElement(RecordingPanel, props));
    await React.act(async () => window.document.querySelector(".recording-submit").click());
    assert.deepEqual(changes, [true]);
    assert.equal(window.document.querySelector(".recording-fields").disabled, true);
    await render(React.createElement(RecordingPanel, { ...props, active: false }));
    assert.deepEqual(changes, [true], "hiding the tab must not abort the session");
    await React.act(async () => rejectPermission(new window.DOMException("Permission canceled", "NotAllowedError")));
    await render(React.createElement(RecordingPanel, props));
    assert.deepEqual(changes, [true, false]);
    assert.equal(window.document.querySelector(".recording-fields").disabled, false);
    assert.match(window.document.querySelector('.recording-error[role="alert"]').textContent, /Permission canceled/);
  } finally {
    await render(null);
    if (descriptor) Object.defineProperty(window.navigator, "mediaDevices", descriptor);
    else delete window.navigator.mediaDevices;
    window.localStorage.removeItem("gfxutl:recording-settings:v1");
  }
});

async function previewController(moduleServer = server) {
  const { EditorController } = await moduleServer.ssrLoadModule("/core/interface/editor-controller.ts");
  const controller = new EditorController(() => {
    throw new Error("Tests must not start a renderer worker");
  });
  const messages = [];
  const renders = [];
  controller.engine.post = (message) => messages.push(message);
  controller.engine.render = (...args) => renders.push(args);
  controller.canvasReady = true;
  controller.connectPreview = () => {};
  controller.resizePreview = () => {};
  controller.schedulePersistence = () => {};
  controller.invalidatePreviewCache = () => {};
  const clip = {
    id: "text-1",
    kind: "title",
    textMode: "2d",
    text: "Original",
    name: "Original",
    start: 0,
    duration: 5,
    y: 0,
    offset: 0,
    color: "#ffffff",
  };
  controller.state = {
    ...controller.getSnapshot(),
    clips: [clip],
    assets: [],
    activePreviewClipId: clip.id,
    selectedClipId: clip.id,
    selectedClipIds: [clip.id],
    previewClipTabs: [clip.id],
    projectDirty: false,
  };
  return { controller, clip, messages, renders };
}

test("GitHub plugin sources normalize repository, revision and package directory inputs", async () => {
  const { resolveGitHubPluginSource, githubPluginBaseUrl } = await server.ssrLoadModule("/core/plugins/plugin-cdn.ts");
  const expected = { kind: "github", repository: "owner/plugin", ref: "v1.2.3", path: "packages/example" };
  assert.deepEqual(resolveGitHubPluginSource("owner/plugin@v1.2.3", "", "packages/example"), expected);
  assert.deepEqual(resolveGitHubPluginSource("https://github.com/owner/plugin/tree/v1.2.3/packages/example"), expected);
  assert.deepEqual(
    resolveGitHubPluginSource("https://cdn.jsdelivr.net/gh/owner/plugin@v1.2.3/packages/example/package.json"),
    expected,
  );
  assert.deepEqual(
    resolveGitHubPluginSource("https://github.com/owner/plugin.git", "v1.2.3", "packages/example"),
    expected,
  );
  assert.equal(resolveGitHubPluginSource("owner/plugin").ref, "latest");
  const branch = resolveGitHubPluginSource(
    "https://github.com/owner/plugin/tree/feature/color/packages/example",
    "feature/color",
  );
  assert.equal(branch.path, "packages/example");
  assert.equal(
    githubPluginBaseUrl(branch),
    "https://cdn.jsdelivr.net/gh/owner/plugin@feature%2Fcolor/packages/example/",
  );
  for (const invalid of [
    "owner",
    "https://example.com/owner/plugin",
    "http://github.com/owner/plugin",
    "owner/..",
    "javascript:alert(1)",
  ])
    assert.throws(() => resolveGitHubPluginSource(invalid));
  assert.throws(() => resolveGitHubPluginSource("owner/plugin", "main", "../outside"));
});

test("jsDelivr resolves relative modules, JSON and versioned npm dependencies on demand", async () => {
  const { JsDelivrPluginResolver, resolveGitHubPluginSource } =
    await server.ssrLoadModule("/core/plugins/plugin-cdn.ts");
  const base = "https://cdn.jsdelivr.net/gh/owner/plugin@v1/packages/example/";
  const files = new Map([
    [
      `${base}package.json`,
      JSON.stringify({
        name: "test-plugin",
        version: "1.0.0",
        gfxutl: { renderer: "./src/main.ts" },
        dependencies: { "tiny-helper": "^1.0.0", "@scope/peer": "~2" },
      }),
    ],
    [`${base}src/main.ts`, "import {value} from './lib/value'; export default () => value;"],
    [`${base}src/lib/value.ts`, "export const value = 42;"],
    [`${base}src/settings.json`, '{"size":2}'],
    [
      "https://cdn.jsdelivr.net/npm/tiny-helper@%5E1.0.0/package.json",
      JSON.stringify({
        name: "tiny-helper",
        version: "1.2.0",
        exports: { "./browser": { browser: "./dist/browser.js" } },
      }),
    ],
    ["https://cdn.jsdelivr.net/npm/tiny-helper@1.2.0/dist/browser.js", "export default 7;"],
    [
      "https://cdn.jsdelivr.net/npm/@scope/peer@~2/package.json",
      JSON.stringify({ name: "@scope/peer", version: "2.3.0", exports: { "./*": "./*.mjs" } }),
    ],
    ["https://cdn.jsdelivr.net/npm/@scope/peer@2.3.0/tools.mjs", "export const tools = true;"],
  ]);
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push(url);
    assert.equal(options.credentials, "omit");
    return new Response(files.get(url) ?? "Missing", { status: files.has(url) ? 200 : 404 });
  };
  const resolver = new JsDelivrPluginResolver(resolveGitHubPluginSource("owner/plugin", "v1", "packages/example"), {
    fetch: fetcher,
  });
  const plugin = await resolver.readPackage();
  assert.equal(plugin.entry, "src/main.ts");
  assert.equal(plugin.name, "test-plugin");
  const entry = await resolver.resolve(plugin.entry);
  const module = await resolver.resolve("./lib/value", entry);
  assert.equal(await resolver.load(module), "export const value = 42;");
  await resolver.resolve("./lib/value", entry);
  assert.equal(calls.filter((url) => url === module).length, 1);
  const json = await resolver.resolve("./settings.json", entry);
  assert.deepEqual(await resolver.load(json), { code: 'export default {"size":2};', moduleType: "js" });
  const dependency = await resolver.resolve("tiny-helper/browser", entry);
  assert.equal(dependency, "https://cdn.jsdelivr.net/npm/tiny-helper@1.2.0/dist/browser.js");
  assert.equal(await resolver.load(dependency), "export default 7;");
  assert.equal(
    await resolver.resolve("@scope/peer/tools", entry),
    "https://cdn.jsdelivr.net/npm/@scope/peer@2.3.0/tools.mjs",
  );
  await assert.rejects(resolver.resolve("undeclared", entry), /package.json/);
  await assert.rejects(resolver.resolve("../../outside.js", entry), /パッケージ外/);
  assert.equal(await resolver.load("https://example.com/unknown.js"), null);
  assert.ok(calls.every((url) => url.startsWith("https://cdn.jsdelivr.net/")));
});

test("jsDelivr plugin loading reports missing, oversized and canceled downloads", async () => {
  const { readGitHubRendererPluginPackage, resolveGitHubPluginSource } =
    await server.ssrLoadModule("/core/plugins/plugin-cdn.ts");
  const source = resolveGitHubPluginSource("owner/plugin", "main");
  await assert.rejects(
    readGitHubRendererPluginPackage(source, { fetch: async () => new Response("Missing", { status: 404 }) }),
    /package.json/,
  );
  await assert.rejects(
    readGitHubRendererPluginPackage(source, { fetch: async () => new Response("Failure", { status: 503 }) }),
    /HTTP 503/,
  );
  await assert.rejects(
    readGitHubRendererPluginPackage(source, { fetch: async () => new Response("x".repeat(4 * 1024 * 1024 + 1)) }),
    /4 MiB/,
  );
  const abort = new AbortController();
  abort.abort();
  let fetched = false;
  await assert.rejects(
    readGitHubRendererPluginPackage(source, {
      signal: abort.signal,
      fetch: async () => {
        fetched = true;
        return new Response("{}");
      },
    }),
    { name: "AbortError" },
  );
  assert.equal(fetched, false);
});

test("GitHub plugins bundle through jsDelivr, reload after project restore and cancel on removal", async () => {
  const { controller } = await previewController();
  const { createProjectDocument, parseProjectDocument } = await server.ssrLoadModule(
    "/core/project/project-document.ts",
  );
  const originalFetch = globalThis.fetch;
  const base = "https://cdn.jsdelivr.net/gh/owner/plugin@v1/";
  const files = new Map([
    [
      `${base}package.json`,
      JSON.stringify({
        name: "remote-example",
        version: "1.0.0",
        gfxutl: { renderer: "index.ts" },
        dependencies: { "math-helper": "^1" },
      }),
    ],
    [
      `${base}index.ts`,
      "import {add} from 'math-helper'; import settings from './settings.json'; export default () => add(settings.value, 2);",
    ],
    [`${base}settings.json`, '{"value":40}'],
    [
      "https://cdn.jsdelivr.net/npm/math-helper@%5E1/package.json",
      JSON.stringify({ name: "math-helper", version: "1.2.3", module: "index.js" }),
    ],
    ["https://cdn.jsdelivr.net/npm/math-helper@1.2.3/index.js", "export const add = (a, b) => a + b;"],
  ]);
  const requests = [];
  const fetcher = async (url) => {
    requests.push(url);
    return new Response(files.get(url) ?? "Missing", { status: files.has(url) ? 200 : 404 });
  };
  const bundles = [];
  controller.engine.loadRendererPlugin = async (bundle) => {
    bundles.push(bundle);
    return {
      id: bundle.id,
      name: bundle.name,
      version: bundle.version,
      entry: bundle.entry,
      source: bundle.source,
      moduleCount: bundle.moduleCount,
      bundleBytes: bundle.code.length,
      status: "active",
    };
  };
  controller.engine.unloadRendererPlugin = () => {};
  try {
    globalThis.fetch = fetcher;
    assert.equal(await controller.loadGitHubRendererPlugin("owner/plugin", "v1"), true);
    const plugin = controller.getSnapshot().plugins[0];
    assert.equal(plugin.status, "active");
    assert.equal(plugin.source.repository, "owner/plugin");
    assert.ok(plugin.moduleCount >= 5);
    assert.equal(new Function(`${bundles[0].code};return __gfxutlPluginExports.default();`)(), 42);
    const source = controller.getSnapshot();
    const restored = parseProjectDocument(
      JSON.stringify(createProjectDocument({ ...source, name: source.projectName })),
    );
    controller.state = { ...source, plugins: restored.plugins.map((item) => ({ ...item, status: "error" })) };
    await controller.reloadRendererPlugin(plugin.id);
    assert.equal(controller.getSnapshot().plugins[0].status, "active");
    assert.equal(bundles.length, 2);
    assert.equal(requests.filter((url) => url === `${base}package.json`).length, 2);
    globalThis.fetch = async () => new Response("Unavailable", { status: 503 });
    assert.equal(await controller.reloadRendererPlugin(plugin.id), false);
    assert.equal(controller.getSnapshot().plugins[0].status, "error");
    assert.match(controller.getSnapshot().plugins[0].error, /HTTP 503/);
    globalThis.fetch = (_url, options) =>
      new Promise((_resolve, reject) =>
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true }),
      );
    const pending = controller.reloadRendererPlugin(plugin.id);
    assert.equal(controller.getSnapshot().plugins[0].status, "loading");
    controller.removeRendererPlugin(plugin.id);
    assert.equal(await pending, false);
    controller.engine.receive({ data: { type: "plugin-state", plugin } });
    assert.equal(controller.getSnapshot().plugins.length, 0);
    assert.equal(bundles.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the plugin tab loads GitHub sources without directory-picker support and exposes reload", async () => {
  const { controller } = await previewController();
  controller.state = { ...controller.getSnapshot(), fileSystemAccess: false, plugins: [] };
  const calls = [];
  let finish;
  controller.loadGitHubRendererPlugin = (...args) => {
    calls.push(args);
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  controller.reloadRendererPlugin = async (id) => {
    calls.push(["reload", id]);
  };
  controller.removeRendererPlugin = (id) => {
    calls.push(["remove", id]);
    controller.updateRuntime({ plugins: [] });
  };
  const { createServer } = await import("vite");
  const pluginServer = await createServer({
    configFile: false,
    cacheDir: join(cacheDir, "plugin-panel"),
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
    plugins: [
      {
        name: "plugin-panel-test-runtime",
        enforce: "pre",
        load(id) {},
      },
    ],
  });
  const { EditorProvider } = await pluginServer.ssrLoadModule("/core/interface/editor-provider.tsx");
  const renderEditor = (children) => render(React.createElement(EditorProvider, { controller }, children));
  try {
    const { PluginPanel } = await pluginServer.ssrLoadModule("/components/plugin-panel.tsx");
    await renderEditor(React.createElement(PluginPanel));
    const inputs = [...window.document.querySelectorAll(".plugin-github-form input")];
    const localButton = [...window.document.querySelectorAll(".plugin-panel-intro button")].find((button) =>
      button.textContent.includes("ディレクトリを選択"),
    );
    assert.equal(localButton.disabled, true);
    assert.match(
      window.document.getElementById(localButton.getAttribute("aria-describedby")).textContent,
      /対応していません/,
    );
    assert.ok(window.document.querySelector(".plugin-empty"));
    const options = window.document.querySelector(".plugin-options");
    assert.equal(options.open, false);
    await React.act(async () => options.querySelector("summary").click());
    assert.equal(options.open, true);
    await inputValue(inputs[0], "owner/plugin");
    await inputValue(inputs[1], "v1");
    await inputValue(inputs[2], "packages/example");
    const form = window.document.querySelector(".plugin-github-form");
    assert.equal(
      form.querySelector(".plugin-url-preview a").href,
      "https://cdn.jsdelivr.net/gh/owner/plugin@v1/packages/example/package.json",
    );
    let parentContextMenu = false;
    const onContextMenu = () => {
      parentContextMenu = true;
    };
    window.document.addEventListener("contextmenu", onContextMenu);
    const contextMenu = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    inputs[0].dispatchEvent(contextMenu);
    window.document.removeEventListener("contextmenu", onContextMenu);
    assert.equal(contextMenu.defaultPrevented, false);
    assert.equal(parentContextMenu, false);
    await React.act(async () => form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    assert.deepEqual(calls, [["owner/plugin", "v1", "packages/example"]]);
    assert.equal(form.querySelector('button[type="submit"]').disabled, true);
    assert.equal(form.getAttribute("aria-busy"), "true");
    await React.act(async () => finish(true));
    assert.equal(form.querySelector('button[type="submit"]').disabled, false);
    assert.match(form.querySelector('[role="status"]').textContent, /追加しました/);
    await inputValue(inputs[0], "https://example.com/owner/plugin");
    await React.act(async () => form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    assert.ok(form.querySelector('[role="alert"]'));
    assert.equal(calls.length, 1);
    await inputValue(inputs[0], "owner/plugin");
    assert.equal(form.querySelector('[role="alert"]'), null);
    const plugin = {
      id: "github:owner/plugin@v1/packages/example",
      name: "Remote",
      entry: "index.js",
      status: "active",
      moduleCount: 2,
      bundleBytes: 2 * 1024 * 1024,
      source: { kind: "github", repository: "owner/plugin", ref: "v1", path: "packages/example" },
    };
    await React.act(async () => controller.updateRuntime({ plugins: [plugin] }));
    assert.equal(window.document.querySelector(".plugin-empty"), null);
    assert.equal(window.document.querySelector(".plugin-source").textContent, "owner/plugin@v1/packages/example");
    assert.match(window.document.querySelector(".plugin-card-meta").textContent, /2 モジュール2.0 MiB/);
    await React.act(async () => window.document.querySelector(".plugin-card-actions button").click());
    assert.deepEqual(calls.at(-1), ["reload", plugin.id]);
    await React.act(async () => form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    await React.act(async () => {
      controller.updateRuntime({ plugins: [{ ...plugin, status: "error", error: "HTTP 503" }] });
      finish(false);
    });
    assert.match(form.querySelector('[role="alert"]').textContent, /HTTP 503/);
    assert.match(window.document.querySelector(".plugin-card-actions button").textContent, /再試行/);
    await React.act(async () => controller.updateRuntime({ plugins: [{ ...plugin, status: "loading" }] }));
    assert.equal(window.document.querySelector(".plugin-card").getAttribute("aria-busy"), "true");
    assert.equal(window.document.querySelector(".plugin-card-actions button").disabled, true);
    assert.match(window.document.querySelector(".plugin-status").textContent, /取得中/);
    await React.act(async () =>
      window.document.querySelector('.plugin-card-actions button[aria-label$="キャンセル"]').click(),
    );
    assert.deepEqual(calls.at(-1), ["remove", plugin.id]);
    assert.ok(window.document.querySelector(".plugin-empty"));
  } finally {
    await renderEditor(null);
    await pluginServer.close();
  }
});

test("the settings tab applies occlusion to render requests and persists it with backwards-compatible defaults", async () => {
  const { controller, renders } = await previewController();
  const { createProjectDocument, parseProjectDocument } = await server.ssrLoadModule(
    "/core/project/project-document.ts",
  );
  let saved = 0;
  controller.schedulePersistence = () => {
    saved++;
  };
  const { createServer } = await import("vite");
  const settingsServer = await createServer({
    configFile: false,
    cacheDir: join(cacheDir, "occlusion-settings"),
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
    plugins: [
      {
        name: "occlusion-settings-runtime",
        enforce: "pre",
        load(id) {},
      },
    ],
  });
  const { EditorProvider } = await settingsServer.ssrLoadModule("/core/interface/editor-provider.tsx");
  const renderEditor = (children) => render(React.createElement(EditorProvider, { controller }, children));
  try {
    const { SettingsPanel } = await settingsServer.ssrLoadModule("/components/settings-panel.tsx");
    await renderEditor(React.createElement(SettingsPanel));
    const toggle = window.document.querySelector('input[aria-label="オクルージョンカリングを有効化"]');
    assert.equal(toggle.checked, false);
    assert.match(window.document.getElementById(toggle.getAttribute("aria-describedby")).textContent, /マスターカメラ/);
    await React.act(async () => toggle.click());
    assert.equal(toggle.checked, true);
    assert.equal(controller.getSnapshot().background.scene.renderer.occlusionCulling, true);
    assert.equal(renders.at(-1)[4].renderer.occlusionCulling, true);
    assert.ok(saved > 0);
    const snapshot = controller.getSnapshot();
    const project = createProjectDocument({ ...snapshot, name: snapshot.projectName });
    assert.equal(parseProjectDocument(JSON.stringify(project)).background.scene.renderer.occlusionCulling, true);
    delete project.background.scene.renderer.occlusionCulling;
    assert.equal(parseProjectDocument(JSON.stringify(project)).background.scene.renderer.occlusionCulling, false);
    await React.act(async () => toggle.click());
    assert.equal(controller.getSnapshot().background.scene.renderer.occlusionCulling, false);
    assert.equal(renders.at(-1)[4].renderer.occlusionCulling, false);
  } finally {
    await renderEditor(null);
    await settingsServer.close();
  }
});

test("portrait panes switch on media drags without remounting and retain desktop layout after rotation", async () => {
  const { controller } = await previewController();
  let playbackToggles = 0;
  controller.togglePlayback = () => {
    playbackToggles++;
  };
  const { createServer } = await import("vite");
  const panels = new Map([
    ["timeline", "TimelinePanel"],
    ["media", "MediaPanel"],
    ["inspector", "InspectorPanel"],
  ]);
  const mobileServer = await createServer({
    configFile: false,
    cacheDir: join(cacheDir, "mobile-panes"),
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
    plugins: [
      {
        name: "mobile-pane-runtime",
        enforce: "pre",
        load(id) {
          for (const [pane, name] of panels) {
            if (id.endsWith(`/components/${pane}-panel.tsx`))
              return `import { createElement } from "react";
          export function ${name}() { return createElement("section", { className: "${pane}-panel panel" }, createElement("input", { "aria-label": "${pane} draft", defaultValue: "" })); }`;
          }
        },
      },
    ],
  });
  const originalViewport = { width: window.innerWidth, height: window.innerHeight };
  const setViewport = (width, height) => {
    window.happyDOM.setViewport({ width, height });
    // Invalidate Happy DOM's computed style cache after viewport changes.
    window.document.body.setAttribute("data-test-viewport", `${width}x${height}`);
  };
  const { EditorProvider } = await mobileServer.ssrLoadModule("/core/interface/editor-provider.tsx");
  const renderEditor = (children) => render(React.createElement(EditorProvider, { controller }, children));
  try {
    setViewport(390, 844);
    const { CompositePanel } = await mobileServer.ssrLoadModule("/components/composite-panel.tsx");
    await renderEditor(
      React.createElement(
        React.Fragment,
        null,
        React.createElement("section", { className: "preview-panel panel" }),
        React.createElement(CompositePanel),
        React.createElement("footer", { className: "status-bar" }),
        React.createElement("div", { className: "panel-resizer" }),
      ),
    );
    const composite = window.document.querySelector(".composite-panel");
    assert.equal(
      composite.lastElementChild,
      composite.querySelector(".composite-tabs"),
      "pane tabs follow the editing content at the bottom",
    );
    const content = (pane) => composite.querySelector(`[data-pane="${pane}"]`);
    const drafts = new Map([...panels.keys()].map((pane) => [pane, content(pane).querySelector("input")]));
    const style = (element) => window.getComputedStyle(element);
    const select = async (label) => {
      const tab = [...composite.querySelectorAll('[role="tab"]')].find(
        (element) => element.querySelector(".fui-Tab__content")?.textContent === label,
      );
      await React.act(async () => tab.click());
      assert.equal(tab.getAttribute("aria-selected"), "true");
      assert.equal(
        window.document.getElementById(tab.getAttribute("aria-controls")),
        content(composite.dataset.activePane),
      );
    };
    assert.equal(style(window.document.body).minWidth, "0");
    assert.equal(style(composite).display, "flex");
    assert.equal(style(content("timeline")).display, "block");
    assert.equal(style(content("media")).display, "none");
    assert.equal(style(window.document.querySelector(".panel-resizer")).display, "none");
    assert.equal(style(window.document.querySelector(".status-bar")).display, "none");
    assert.equal(style(window.document.querySelector(".preview-panel")).bottom, "auto");
    await select("メディア");
    await inputValue(drafts.get("media"), "recording settings");
    await select("プロパティ");
    await inputValue(drafts.get("inspector"), "clip properties");
    await select("タイムライン");
    for (const [pane, input] of drafts) assert.equal(content(pane).querySelector("input"), input);
    assert.equal(drafts.get("media").value, "recording settings");
    assert.equal(drafts.get("inspector").value, "clip properties");
    const toolbarButton = (label) => composite.querySelector(`.mobile-editing-toolbar button[aria-label="${label}"]`);
    await React.act(async () => toolbarButton("再生").click());
    assert.equal(playbackToggles, 1);
    const initialZoom = controller.getSnapshot().zoom;
    await React.act(async () => toolbarButton("タイムラインを拡大").click());
    assert.ok(controller.getSnapshot().zoom > initialZoom);
    await React.act(async () => toolbarButton("タイムラインを縮小").click());
    assert.equal(controller.getSnapshot().zoom, initialZoom);
    await React.act(async () => toolbarButton("1フレーム進む").click());
    assert.equal(controller.getSnapshot().currentTime, 1 / controller.getSnapshot().fps);
    await select("メディア");
    await React.act(async () => toolbarButton("1フレーム戻る").click());
    assert.equal(controller.getSnapshot().currentTime, 0);
    const timelineTab = composite.querySelector('.composite-tabs [value="timeline"]');
    const hoverTimeline = async (eventType, types) => {
      const dataTransfer = {
        types,
        dropEffect: "none",
        getData() {
          throw new Error("drag data is protected before drop");
        },
      };
      const event = new window.Event(eventType, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
      // A finger may be over the label inside the tab button.
      await React.act(async () => timelineTab.querySelector(".fui-Tab__content").dispatchEvent(event));
      return { event, dataTransfer };
    };
    for (const types of [["text/plain"], ["Files"], []]) {
      const { event } = await hoverTimeline("dragenter", types);
      assert.equal(composite.dataset.activePane, "media");
      assert.equal(event.defaultPrevented, false);
    }
    for (const type of ["application/x-gfxutl-asset", "application/x-gfxutl-path"]) {
      for (const eventType of ["dragenter", "dragover"]) {
        await select("メディア");
        const { event, dataTransfer } = await hoverTimeline(eventType, [type, "text/plain"]);
        assert.equal(event.defaultPrevented, true);
        assert.equal(dataTransfer.dropEffect, "copy");
        assert.equal(composite.dataset.activePane, "timeline");
        assert.equal(timelineTab.getAttribute("aria-selected"), "true");
        assert.equal(style(content("timeline")).display, "block");
        assert.equal(content("media").querySelector("input"), drafts.get("media"));
        assert.equal(drafts.get("media").value, "recording settings");
      }
    }
    await select("メディア");
    setViewport(768, 1024);
    assert.equal(style(composite).display, "flex");
    assert.equal(style(content("media")).display, "block");
    setViewport(1366, 768);
    assert.equal(style(composite).display, "contents");
    assert.equal(style(composite.querySelector(".mobile-pane-header")).display, "none");
    assert.equal(style(composite.querySelector(".composite-tabs")).display, "none");
    for (const pane of panels.keys()) assert.equal(style(content(pane)).display, "contents");
    setViewport(390, 844);
    assert.equal(style(content("media")).display, "block");
    assert.equal(drafts.get("media").value, "recording settings");
  } finally {
    await renderEditor(null);
    window.happyDOM.setViewport(originalViewport);
    window.document.body.removeAttribute("data-test-viewport");
    await mobileServer.close();
  }
});

test("timeline bars keep the same height at every zoom and group ranges stay resizable", async () => {
  const { controller } = await previewController();
  const clips = ["group", "video", "audio", "title", "title", "object", "filter"].map((kind, index) => ({
    id: `uniform-${index}`,
    kind,
    name: kind,
    start: kind === "group" ? 0 : 1,
    duration: kind === "group" ? 20 : 2,
    offset: 0,
    y: 20 + index * 40,
    color: "#8899aa",
    groupHeight: kind === "group" ? 300 : undefined,
    textMode: kind === "title" ? (index === 3 ? "2d" : "3d") : undefined,
    groupId: index ? "uniform-0" : undefined,
  }));
  controller.state = {
    ...controller.getSnapshot(),
    clips,
    selectedClipId: clips[0].id,
    selectedClipIds: [clips[0].id],
    timelineVerticalZoom: 1,
  };
  const { createServer } = await import("vite");
  const timelineServer = await createServer({
    configFile: false,
    cacheDir: join(cacheDir, "uniform-timeline"),
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
    plugins: [
      {
        name: "timeline-test-runtime",
        enforce: "pre",
        load(id) {},
      },
    ],
  });
  const { EditorProvider } = await timelineServer.ssrLoadModule("/core/interface/editor-provider.tsx");
  const renderEditor = (children) => render(React.createElement(EditorProvider, { controller }, children));
  try {
    const { TimelinePanel } = await timelineServer.ssrLoadModule("/components/timeline-panel.tsx");
    await renderEditor(React.createElement(TimelinePanel));
    const touchDown = new window.PointerEvent("pointerdown", {
      pointerType: "touch",
      button: 0,
      bubbles: true,
      cancelable: true,
    });
    await React.act(async () => window.document.querySelector(".timeline-workspace").dispatchEvent(touchDown));
    assert.equal(touchDown.defaultPrevented, false, "touches on empty space must allow native scrolling");
    for (const zoom of [1, 0.5, 2]) {
      await React.act(async () => controller.setTimelineVerticalZoom(zoom));
      const bars = [...window.document.querySelectorAll(".timeline-clip")];
      assert.equal(bars.length, clips.length);
      assert.ok(bars.every((bar) => bar.dataset.height === "32" && bar.style.height === `${32 * zoom}px`));
      const bounds = window.document.querySelector(".timeline-group-bounds");
      assert.equal(bounds.style.height, `${300 * zoom}px`);
      assert.equal(bounds.querySelectorAll(".group-resize-handle").length, 8);
    }
    await React.act(async () => controller.resizeTimelineGroup(clips[0].id, 0, 20, 20, 400));
    assert.equal(window.document.querySelector(".timeline-group-bounds").style.height, "800px");
    assert.equal(window.document.querySelector(".clip-group").style.height, "64px");
    assert.ok(
      controller
        .getSnapshot()
        .clips.slice(1)
        .every((clip) => clip.groupId === clips[0].id),
    );
  } finally {
    await renderEditor(null);
    await timelineServer.close();
  }
});

test("2D text formatting controls update rendering, preserve project data and support undo", async () => {
  const { controller, clip, messages } = await previewController();
  const { Text2DFormatting } = await server.ssrLoadModule("/components/text2d-formatting.tsx");
  const { createProjectDocument, parseProjectDocument } = await server.ssrLoadModule(
    "/core/project/project-document.ts",
  );
  function Formatting() {
    const snapshot = React.useSyncExternalStore(controller.subscribe, controller.getSnapshot);
    return React.createElement(Text2DFormatting, {
      clip: snapshot.clips[0],
      onChange: (patch) => controller.updateClip(clip.id, patch),
    });
  }
  await render(React.createElement(Formatting));
  const button = (label) => window.document.querySelector(`button[aria-label="${label}"]`);
  assert.equal(button("中央揃え").getAttribute("aria-pressed"), "true");
  for (const label of ["太字", "斜体", "下線"]) {
    assert.equal(button(label).getAttribute("aria-pressed"), "false");
    await React.act(async () => button(label).click());
    assert.equal(button(label).getAttribute("aria-pressed"), "true");
  }
  await React.act(async () => button("左揃え").click());
  assert.equal(button("中央揃え").getAttribute("aria-pressed"), "false");
  assert.equal(controller.getSnapshot().clips[0].textAlign, "left");
  await React.act(async () => button("右揃え").click());
  assert.equal(button("左揃え").getAttribute("aria-pressed"), "false");
  const geometry = messages.filter((message) => message.type === "timeline-patch").at(-1).patch.upserts[0]
    .sceneObject.geometry;
  assert.equal(geometry.bold, true);
  assert.equal(geometry.italic, true);
  assert.equal(geometry.underline, true);
  assert.equal(geometry.textAlign, "right");
  const snapshot = controller.getSnapshot();
  const restored = parseProjectDocument(
    JSON.stringify(createProjectDocument({ ...snapshot, name: snapshot.projectName })),
  );
  for (const property of ["textBold", "textItalic", "textUnderline", "textAlign"])
    assert.equal(restored.clips[0][property], snapshot.clips[0][property]);
  // Separate the rendering assertions from history coalescing timing.
  while (controller.getSnapshot().canUndo) await React.act(async () => controller.undo());
  for (const label of ["太字", "斜体", "下線"]) assert.equal(button(label).getAttribute("aria-pressed"), "false");
  assert.equal(button("中央揃え").getAttribute("aria-pressed"), "true");
  while (controller.getSnapshot().canRedo) await React.act(async () => controller.redo());
  assert.equal(button("右揃え").getAttribute("aria-pressed"), "true");
  for (const label of ["太字", "斜体", "下線"]) {
    await React.act(async () => button(label).click());
    assert.equal(button(label).getAttribute("aria-pressed"), "false");
  }
});

test("Canvas 2D text styles and line alignment use the same positions as insertion carets", async () => {
  const { Text2DObject } = await server.ssrLoadModule("/core/modules/built-in-objects/text2d/index.ts");
  const original = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
  const canvases = [];
  class RecordingCanvas {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      this.context = {
        font: "",
        fills: [],
        underlines: [],
        outlineUnderlines: [],
        measureText(text) {
          return { width: [...text].length * 50 };
        },
        clearRect() {},
        save() {},
        restore() {},
        strokeText() {},
        fillText(text, x, y) {
          this.fills.push({ text, x, y, font: this.font });
        },
        fillRect(...rect) {
          this.underlines.push(rect);
        },
        strokeRect(...rect) {
          this.outlineUnderlines.push(rect);
        },
      };
      canvases.push(this);
    }
    getContext(kind, options) {
      assert.equal(kind, "2d");
      assert.equal(options.willReadFrequently, true);
      return this.context;
    }
  }
  Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, value: RecordingCanvas });
  try {
    for (const textAlign of ["left", "center", "right"]) {
      const geometry = Text2DObject.createGeometry({
        id: "styled",
        kind: "text2d",
        text: "ABCD\nX",
        size: 1,
        rasterPixelsPerUnit: 100,
        bold: true,
        italic: true,
        underline: true,
        textAlign,
        outlineWidth: 2,
      });
      const context = canvases.at(-1).context;
      const [long, short] = context.fills;
      assert.match(long.font, /^italic 700 100px /);
      assert.equal(context.underlines.length, 2);
      assert.equal(context.outlineUnderlines.length, 2);
      if (textAlign === "left") assert.equal(short.x, long.x);
      else if (textAlign === "right") assert.equal(short.x + 50, long.x + 200);
      else assert.equal(short.x + 25, long.x + 100);
      const positions = geometry.userData.gfxCanvasText.caretPositions;
      const delta = positions.find((position) => position.offset === 5).x - positions[0].x;
      assert.ok(Math.abs(delta - (short.x - long.x) / 100) < 1e-6);
      geometry.dispose();
    }
    const plain = Text2DObject.createGeometry({ id: "plain", kind: "text2d", text: "Text" });
    assert.match(canvases.at(-1).context.fills[0].font, /^normal normal /);
    assert.equal(canvases.at(-1).context.underlines.length, 0);
    plain.dispose();
  } finally {
    if (original) Object.defineProperty(globalThis, "OffscreenCanvas", original);
    else delete globalThis.OffscreenCanvas;
  }
});

test("Spectrum v3 color pickers show an opaque editor and publish only the latest color per frame", async () => {
  const { ColorPickerField } = await server.ssrLoadModule("/components/ui/color-picker-field.tsx");
  const changes = [];
  let setExternalValue;
  function ControlledColor() {
    const [value, setValue] = React.useState("#ff0000");
    setExternalValue = setValue;
    return React.createElement(ColorPickerField, {
      label: "背景色",
      value,
      showValue: true,
      onChange: (next) => {
        changes.push(next);
        setValue(next);
      },
    });
  }
  await render(React.createElement(ControlledColor));
  const button = window.document.querySelector(".color-picker-provider button");
  assert.ok(button);
  assert.equal(window.document.querySelector('input[type="color"]'), null);
  await React.act(async () => button.click());
  const dialog = window.document.querySelector('[role="dialog"]');
  assert.ok(dialog);
  const sliders = [...dialog.querySelectorAll('input[type="range"]')];
  assert.equal(sliders.length, 3);
  const hue = sliders.find((slider) => Number(slider.max) === 360);
  assert.ok(hue, sliders.map((slider) => slider.outerHTML).join("\n"));
  const scheduled = new Map();
  const requestFrame = window.requestAnimationFrame;
  const cancelFrame = window.cancelAnimationFrame;
  let nextFrame = 0;
  window.requestAnimationFrame = (callback) => {
    const id = ++nextFrame;
    scheduled.set(id, callback);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    scheduled.delete(id);
  };
  try {
    for (let index = 0; index < 3; index++) {
      await React.act(async () =>
        hue.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })),
      );
    }
    assert.equal(changes.length, 0);
    const draft = window.document.querySelector(".color-field code").textContent;
    assert.notEqual(draft, "#ff0000");
    await React.act(async () => {
      for (const callback of scheduled.values()) callback(0);
      scheduled.clear();
    });
    assert.deepEqual(changes, [draft]);
    await React.act(async () =>
      hue.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })),
    );
    const final = window.document.querySelector(".color-field code").textContent;
    await React.act(async () =>
      hue.dispatchEvent(new window.KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true })),
    );
    assert.equal(changes.at(-1), final);
    assert.notEqual(final, draft);
    await React.act(async () =>
      hue.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })),
    );
    const beforeExternalChange = changes.length;
    await React.act(async () => setExternalValue("#00ff00"));
    assert.equal(window.document.querySelector(".color-field code").textContent, "#00ff00");
    await React.act(async () => {
      for (const callback of scheduled.values()) callback(0);
      scheduled.clear();
    });
    assert.equal(changes.length, beforeExternalChange);
    await React.act(async () =>
      hue.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })),
    );
    const beforeUnmount = window.document.querySelector(".color-field code").textContent;
    await render(null);
    assert.equal(changes.at(-1), beforeUnmount);
  } finally {
    await render(null);
    window.requestAnimationFrame = requestFrame;
    window.cancelAnimationFrame = cancelFrame;
  }
});

test("3D text color updates reuse materials without recompiling shaders", async () => {
  const { createGfxTextDocument } = await server.ssrLoadModule("/core/interface/gfxtext-document.ts");
  const { createGfxTextPreviewMaterial, updateGfxTextPreviewMaterial } = await server.ssrLoadModule(
    "/components/gfxtext/preview-material.ts",
  );
  const document = createGfxTextDocument();
  const material = createGfxTextPreviewMaterial(document);
  const version = material.version;
  let disposals = 0;
  material.addEventListener("dispose", () => disposals++);
  for (const textColor of ["#ff0000", "#00ff00", "#0000ff"]) {
    document.textColor = textColor;
    document.material.emissive = textColor;
    assert.equal(updateGfxTextPreviewMaterial(material, document), material);
    assert.equal(material.color.getHexString(), textColor.slice(1));
    assert.equal(material.emissive.getHexString(), textColor.slice(1));
    assert.equal(material.version, version);
    assert.equal(disposals, 0);
  }
  document.material.type = "physical";
  const replacement = updateGfxTextPreviewMaterial(material, document);
  assert.equal(replacement.type, "MeshPhysicalMaterial");
  assert.equal(disposals, 1);
  replacement.dispose();
});

test("scene and effect color edits keep GPU shader nodes and material versions", async () => {
  const THREE = await import("three/webgpu");
  const { ThreeSceneCore } = await server.ssrLoadModule("/core/engine/three-scene-core.ts");
  const core = new ThreeSceneCore(new THREE.Scene());
  try {
    for (const effects of [
      [],
      [{ id: "tint", kind: "tint", enabled: true, params: { red: 40, green: 60, blue: 80 } }],
    ]) {
      const spec = {
        id: "color-object",
        geometry: { id: "box", kind: "box" },
        material: { kind: "standard", color: 0x123456, effects },
      };
      const root = await core.upsert(spec);
      const material = root.material;
      const graph = material.colorNode;
      const version = material.version;
      for (let index = 0; index < 60; index++) {
        const nextEffects = effects.map((effect) => ({ ...effect, params: { ...effect.params, red: index + 1 } }));
        const next = await core.upsert({
          ...spec,
          material: { ...spec.material, color: 0x123457 + index, emissive: index, effects: nextEffects },
        });
        assert.equal(next, root);
        assert.equal(next.material, material);
        assert.equal(material.colorNode, graph);
        assert.equal(material.version, version);
        assert.equal(material.color.getHex(), 0x123457 + index);
        assert.equal(material.emissive.getHex(), index);
      }
      if (effects.length) {
        const white = await core.upsert({
          ...spec,
          material: { ...spec.material, effects: [{ ...effects[0], params: { red: 100, green: 100, blue: 100 } }] },
        });
        assert.equal(white.material.colorNode, graph);
        assert.equal(white.material.version, version);
      }
      const changed = await core.upsert({
        ...spec,
        material: {
          ...spec.material,
          effects: [...effects, { id: "contrast", kind: "contrast", enabled: true, params: { amount: 50 } }],
        },
      });
      assert.notEqual(changed.material.colorNode, graph);
      assert.ok(changed.material.version > version);
      core.remove(spec.id);
    }
  } finally {
    core.dispose();
  }
});

test("effect color bindings retain RGB nodes, defaults and structural invalidation", async () => {
  const { EffectColorBindings, shaderEffectStructure } = await server.ssrLoadModule(
    "/core/engine/effect-color-bindings.ts",
  );
  const bindings = new EffectColorBindings();
  const effect = {
    id: "range",
    kind: "colorRange",
    enabled: true,
    params: { sourcered: 100, sourcegreen: 25, sourceblue: 0, threshold: 20 },
  };
  const source = bindings.resolve(effect, "source", [100, 0, 0]);
  const target = bindings.resolve(effect, "target", [0, 0, 100]);
  assert.deepEqual(source.value.toArray(), [1, 0.25, 0]);
  assert.deepEqual(target.value.toArray(), [0, 0, 1]);
  const signature = JSON.stringify(shaderEffectStructure([effect]));
  const changed = { ...effect, params: { ...effect.params, sourcered: 10, targetgreen: 75 } };
  bindings.update([changed]);
  assert.equal(bindings.resolve(changed, "source", [100, 0, 0]), source);
  assert.deepEqual(source.value.toArray(), [0.1, 0.25, 0]);
  assert.deepEqual(target.value.toArray(), [0, 0.75, 1]);
  assert.equal(JSON.stringify(shaderEffectStructure([changed])), signature);
  assert.notEqual(
    JSON.stringify(shaderEffectStructure([{ ...changed, params: { ...changed.params, threshold: 40 } }])),
    signature,
  );
});

test("2D text colors reuse shared coverage textures and update each object's palette and caret", async () => {
  const THREE = await import("three/webgpu");
  const { ThreeSceneCore } = await server.ssrLoadModule("/core/engine/three-scene-core.ts");
  const { ThreeTextCaret } = await server.ssrLoadModule("/core/engine/three-text-caret.ts");
  const original = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
  let canvases = 0;
  let measurements = 0;
  class ColorMaskCanvas {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      canvases++;
    }
    getContext(_, options) {
      assert.equal(options.willReadFrequently, true);
      return {
        measureText(text) {
          measurements++;
          return { width: text.length * 50 };
        },
        clearRect() {},
        save() {},
        restore() {},
        fillText() {},
        strokeText() {},
        fillRect() {},
        strokeRect() {},
      };
    }
  }
  Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, value: ColorMaskCanvas });
  const core = new ThreeSceneCore(new THREE.Scene());
  const caret = new ThreeTextCaret();
  try {
    const spec = {
      id: "text-a",
      geometry: {
        id: "text",
        kind: "text2d",
        text: "Shared text",
        color: 0x112233,
        outlineColor: 0xffffff,
        outlineWidth: 2,
      },
      material: { kind: "standard", color: 0xffffff, transparent: true },
    };
    const first = await core.upsert(spec);
    const second = await core.upsert({ ...spec, id: "text-b", geometry: { ...spec.geometry, color: 0x990000 } });
    assert.equal(first.geometry, second.geometry);
    const beforeCanvases = canvases;
    const beforeMeasurements = measurements;
    const texture = first.material.map;
    assert.equal(texture.colorSpace, THREE.NoColorSpace);
    const textureVersion = texture.version;
    const materialVersion = first.material.version;
    const graph = first.material.colorNode;
    const secondPalette = second.material.userData.gfxMaterialEffects.color;
    for (let index = 0; index < 60; index++) {
      const next = await core.upsert({
        ...spec,
        geometry: { ...spec.geometry, color: 0x112234 + index, outlineColor: index },
      });
      assert.equal(next, first);
      assert.equal(first.geometry, second.geometry);
      assert.equal(first.material.map, texture);
      assert.equal(texture.version, textureVersion);
      assert.equal(first.material.version, materialVersion);
      assert.equal(first.material.colorNode, graph);
      assert.equal(first.material.userData.gfxMaterialEffects.color.value.getHex(), 0x112234 + index);
      assert.equal(first.material.userData.gfxMaterialEffects.outlineColor.value.getHex(), index);
      assert.equal(secondPalette.value.getHex(), 0x990000);
      caret.sync(first, 2, true);
      assert.equal(caret.line.material.color.getHex(), 0x112234 + index);
    }
    assert.equal(canvases, beforeCanvases);
    assert.equal(measurements, beforeMeasurements);
    const resized = await core.upsert({ ...spec, geometry: { ...spec.geometry, size: 2 } });
    assert.notEqual(resized.geometry, second.geometry);
    assert.ok(canvases > beforeCanvases);
  } finally {
    caret.dispose();
    core.dispose();
    if (original) Object.defineProperty(globalThis, "OffscreenCanvas", original);
    else delete globalThis.OffscreenCanvas;
  }
});

test("color edits preserve other render nodes and defer RAM preview encoding", async () => {
  const { controller, clip, renders } = await previewController();
  controller.state = {
    ...controller.getSnapshot(),
    activePreviewClipId: null,
    activePreviewView: "camera",
    clips: Array.from({ length: 20 }, (_, index) => ({ ...clip, id: `retained-${index}`, y: index * 40 })),
  };
  let mediaPlans = 0;
  const build = controller.mediaReadPlanner.build.bind(controller.mediaReadPlanner);
  controller.mediaReadPlanner.build = (...args) => {
    mediaPlans++;
    return build(...args);
  };
  controller.renderPreview(false);
  const before = controller.getRenderClips();
  const exportSettings = controller.getSnapshot().exportSettings;
  controller.updateClip(before[0].id, { textColor: 0xff0000 });
  const after = controller.getRenderClips();
  assert.notEqual(after[0], before[0]);
  assert.ok(after.slice(1).every((node, index) => node === before[index + 1]));
  assert.equal(mediaPlans, 1);
  assert.equal(controller.getSnapshot().exportSettings, exportSettings);
  for (let index = 0; index < 20; index++) {
    controller.updateBackground({ color: index });
    const scene = controller.getSnapshot().background.scene;
    controller.updateSceneSettings({ background: { ...scene.background, fogColor: index } });
  }
  assert.ok(renders.length > 20);
  assert.ok(renders.every((args) => args[1] === false));
  controller.updateClip(before[0].id, { start: 1 });
  assert.equal(mediaPlans, 2);
});

test("background and fog colors retain their Three.js objects", async () => {
  const THREE = await import("three/webgpu");
  const { ThreeRendererCore } = await server.ssrLoadModule("/core/engine/three-renderer-core.ts");
  const { controller } = await previewController();
  const core = Object.create(ThreeRendererCore.prototype);
  core.scene = new THREE.Scene();
  core.callbacks = {};
  const settings = structuredClone(controller.getSnapshot().background.scene);
  settings.background.fogEnabled = true;
  core.applySceneSettings(settings);
  const background = core.scene.background;
  const fog = core.scene.fog;
  for (let index = 0; index < 60; index++) {
    settings.background.color = index;
    settings.background.fogColor = index + 1;
    core.applySceneSettings(settings);
    assert.equal(core.scene.background, background);
    assert.equal(core.scene.fog, fog);
    assert.equal(background.getHex(), index);
    assert.equal(fog.color.getHex(), index + 1);
  }
});

test("Space toggles playback after focusing other panels without activating their controls", async () => {
  const { controller } = await previewController();
  let toggles = 0;
  let activations = 0;
  controller.togglePlayback = () => {
    toggles++;
  };
  const { createServer } = await import("vite");
  const panels = new Map([
    ["media-panel", "MediaPanel"],
    ["preview-panel", "PreviewPanel"],
    ["inspector-panel", "InspectorPanel"],
    ["timeline-panel", "TimelinePanel"],
    ["status-bar", "StatusBar"],
    ["panel-resizers", "PanelResizers"],
    ["editor-context-menu", "EditorContextMenu"],
  ]);
  const keyboardServer = await createServer({
    configFile: false,
    cacheDir: join(cacheDir, "keyboard"),
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
    plugins: [
      {
        name: "keyboard-test-runtime",
        enforce: "pre",
        load(id) {
          for (const [file, name] of panels) {
            if (id.endsWith(`/components/${file}.tsx`)) return `export function ${name}() { return null; }`;
          }
        },
      },
    ],
  });
  const { EditorProvider } = await keyboardServer.ssrLoadModule("/core/interface/editor-provider.tsx");
  const renderEditor = (children) => render(React.createElement(EditorProvider, { controller }, children));
  try {
    const { App } = await keyboardServer.ssrLoadModule("/App.tsx");
    const { Tab, TabList, Toolbar, ToolbarButton } = await import("@fluentui/react-components");
    await renderEditor(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(App),
        React.createElement(Button, { id: "media-action", onClick: () => activations++ }, "Media"),
        React.createElement(
          TabList,
          { onTabSelect: () => activations++ },
          React.createElement(Tab, { value: "camera" }, "Camera"),
        ),
        React.createElement(
          Toolbar,
          null,
          React.createElement(ToolbarButton, { onClick: () => activations++ }, "Inspector"),
        ),
        React.createElement("textarea"),
        React.createElement("input"),
        React.createElement("select", null, React.createElement("option", null, "Value")),
        React.createElement("div", { contentEditable: true, tabIndex: 0 }),
        ...["textbox", "combobox", "listbox", "dialog", "alertdialog", "menu"].map((role) =>
          React.createElement("div", { key: role, role, tabIndex: 0 }),
        ),
      ),
    );
    const press = async (target, options = {}) => {
      const event = new window.KeyboardEvent("keydown", {
        key: " ",
        code: "Space",
        bubbles: true,
        cancelable: true,
        ...options,
      });
      await React.act(async () => {
        target.focus();
        assert.equal(window.document.activeElement, target);
        target.dispatchEvent(event);
      });
      return event;
    };
    assert.equal((await press(window.document.body)).defaultPrevented, true);
    assert.equal(toggles, 1);
    for (const control of window.document.querySelectorAll("#media-action, [role='tab'], [role='toolbar'] button")) {
      if (control.disabled) continue;
      await React.act(async () => {
        control.focus();
        control.click();
      });
      const clicksBeforeSpace = activations;
      const before = toggles;
      assert.equal((await press(control)).defaultPrevented, true);
      assert.equal(toggles, before + 1);
      assert.equal((await press(control, { repeat: true })).defaultPrevented, true);
      assert.equal(toggles, before + 1);
      assert.equal(activations, clicksBeforeSpace);
      assert.equal((await press(control, { key: "Enter", code: "Enter" })).defaultPrevented, false);
    }
    const before = toggles;
    for (const control of window.document.querySelectorAll(
      "#main textarea, #main input, #main select, #main [contenteditable], #main [role='textbox'], #main [role='combobox'], #main [role='listbox'], #main [role='dialog'], #main [role='alertdialog'], #main [role='menu']",
    )) {
      assert.equal((await press(control)).defaultPrevented, false);
      assert.equal(toggles, before);
    }
    controller.state = { ...controller.getSnapshot(), dialog: { kind: "new-project" } };
    assert.equal((await press(window.document.querySelector("#media-action"))).defaultPrevented, false);
    assert.equal(toggles, before);
  } finally {
    await renderEditor(null);
    await keyboardServer.close();
  }
});

test("transparent preview text input streams multiline and IME input without intercepting text editing", async () => {
  const { PreviewTextEditor } = await server.ssrLoadModule("/components/preview-text-editor.tsx");
  const clip = { id: "text-1", text: "Original", name: "Original" };
  const changes = [];
  const carets = [];
  let commits = 0;
  let cancels = 0;
  let stageKeys = 0;
  let stagePointers = 0;
  let caretLocationListener;
  const subscribeCaretPosition = (listener) => {
    caretLocationListener = listener;
    return () => {
      caretLocationListener = undefined;
    };
  };
  const show = async (key) =>
    render(
      React.createElement(
        "div",
        null,
        React.createElement(
          "div",
          {
            className: "preview-stage",
            tabIndex: 0,
            onKeyDown: () => stageKeys++,
            onPointerDown: () => stagePointers++,
          },
          React.createElement(PreviewTextEditor, {
            key,
            clip,
            subscribeCaretPosition,
            onPickCaret: async () => 3,
            onChange: (value) => changes.push(value),
            onCaretChange: (offset, visible) => carets.push({ offset, visible }),
            onCommit: () => commits++,
            onCancel: () => cancels++,
          }),
        ),
        React.createElement("button", { id: "outside-text-editor" }, "Outside"),
      ),
    );
  await show("commit");
  let textarea = window.document.querySelector(".preview-text-input");
  assert.equal(window.document.activeElement, textarea);
  assert.equal(textarea.selectionStart, clip.text.length);
  assert.equal(textarea.selectionEnd, clip.text.length);
  assert.deepEqual(carets.at(-1), { offset: clip.text.length, visible: true });
  const style = window.getComputedStyle(textarea);
  assert.equal(style.backgroundColor, "transparent");
  assert.equal(style.color, "transparent");
  assert.equal(style.caretColor, "transparent");
  assert.equal(style.userSelect, "none");
  assert.equal(style.width, "1px");
  assert.equal(style.height, "1px");
  await React.act(async () =>
    caretLocationListener({ clipId: clip.id, offset: clip.text.length, position: { x: 0.23, y: 0.71 } }),
  );
  assert.equal(textarea.style.left, "23%");
  assert.equal(textarea.style.top, "71%");
  await React.act(async () =>
    caretLocationListener({ clipId: "another-clip", offset: clip.text.length, position: { x: 0, y: 0 } }),
  );
  await React.act(async () => caretLocationListener({ clipId: clip.id, offset: 1, position: { x: 0, y: 0 } }));
  assert.equal(textarea.style.left, "23%");
  await React.act(async () =>
    caretLocationListener({ clipId: clip.id, offset: clip.text.length, position: { x: 1.25, y: -0.2 } }),
  );
  assert.equal(textarea.style.left, "125%");
  assert.equal(textarea.style.top, "-20%");
  assert.equal(window.document.activeElement, textarea);
  assert.equal(window.document.querySelector(".preview-text-editor button"), null);
  await inputValue(textarea, "日本語\nSecond line");
  assert.equal(changes.at(-1), "日本語\nSecond line");
  await React.act(async () => {
    textarea.setSelectionRange(0, 3);
    textarea.dispatchEvent(new window.Event("select", { bubbles: true }));
    const selectAll = new window.KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true });
    textarea.dispatchEvent(selectAll);
    assert.equal(selectAll.defaultPrevented, true);
  });
  assert.equal(textarea.selectionStart, textarea.selectionEnd);
  assert.deepEqual(carets.at(-1), { offset: textarea.selectionEnd, visible: true });
  assert.equal(commits, 0);
  await React.act(async () => {
    textarea.dispatchEvent(new window.CompositionEvent("compositionstart", { bubbles: true }));
    textarea.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    textarea.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  assert.equal(commits, 0);
  assert.equal(cancels, 0);
  await React.act(async () => textarea.dispatchEvent(new window.CompositionEvent("compositionend", { bubbles: true })));
  await React.act(async () => {
    const enter = new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    textarea.dispatchEvent(enter);
    assert.equal(enter.defaultPrevented, false);
    textarea.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true }));
    textarea.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
  });
  assert.equal(stageKeys, 0);
  assert.equal(stagePointers, 0);
  assert.equal(commits, 1);
  assert.equal(window.document.activeElement.className, "preview-stage");

  await show("cancel");
  textarea = window.document.querySelector(".preview-text-input");
  await inputValue(textarea, "");
  assert.equal(changes.at(-1), "");
  await React.act(async () =>
    textarea.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
  );
  assert.equal(cancels, 1);
  assert.equal(commits, 1);

  await show("blur");
  textarea = window.document.querySelector(".preview-text-input");
  await inputValue(textarea, "Blur applies");
  await React.act(async () => window.document.querySelector("#outside-text-editor").focus());
  assert.equal(commits, 2);
  assert.equal(window.document.activeElement.id, "outside-text-editor");
});

test("2D text drafts reach renderer patches immediately and commit as a single undoable change", async () => {
  const { controller, clip, messages, renders } = await previewController();
  controller.previewText(clip.id, "First");
  controller.previewText(clip.id, "First\n日本語");
  controller.previewTextCaret(clip.id, 3, true);
  assert.deepEqual(messages.at(-1), { type: "text-caret", clipId: clip.id, offset: 3, visible: true });
  const lastPatch = () => messages.filter((message) => message.type === "timeline-patch").at(-1);
  assert.equal(lastPatch().patch.upserts[0].sceneObject.geometry.text, "First\n日本語");
  assert.equal(controller.getSnapshot().clips[0].text, "Original");
  assert.equal(controller.getSnapshot().projectDirty, false);
  assert.equal(controller.getSnapshot().canUndo, false);
  assert.equal(renders.length, 2);
  assert.ok(renders.every((args) => args[1] === false));
  controller.finishPreviewTextEdit(clip.id, false);
  assert.deepEqual(messages.filter((message) => message.type === "text-caret").at(-1), {
    type: "text-caret",
    clipId: undefined,
    offset: 0,
    visible: false,
  });
  assert.equal(lastPatch().patch.upserts[0].sceneObject.geometry.text, "Original");
  assert.equal(controller.getSnapshot().canUndo, false);

  controller.previewText(clip.id, "Changed\nLine 2");
  controller.finishPreviewTextEdit(clip.id, true);
  assert.equal(controller.getSnapshot().clips[0].text, "Changed\nLine 2");
  assert.equal(controller.getSnapshot().clips[0].name, "Changed");
  assert.equal(controller.getSnapshot().projectDirty, true);
  controller.undo();
  assert.equal(controller.getSnapshot().clips[0].text, "Original");
  assert.equal(controller.getSnapshot().canUndo, false);
  controller.redo();
  assert.equal(controller.getSnapshot().clips[0].text, "Changed\nLine 2");

  controller.previewText(clip.id, "");
  assert.equal(lastPatch().patch.upserts[0].sceneObject.geometry.text, "");
  controller.finishPreviewTextEdit(clip.id, true);
  assert.equal(controller.getSnapshot().clips[0].text, "");
  assert.equal(controller.getSnapshot().clips[0].name, "2D Text");
  controller.updateClip(clip.id, { locked: true });
  const beforeLockedInput = messages.length;
  controller.previewText(clip.id, "Blocked");
  assert.equal(messages.length, beforeLockedInput);
});

test("2D text editing bounds follow the camera, parent transforms and clipping", async () => {
  const THREE = await import("three/webgpu");
  const { previewTextBounds } = await server.ssrLoadModule("/core/engine/preview-text-bounds.ts");
  const camera = new THREE.OrthographicCamera(-10, 10, 5, -5, 0.1, 100);
  camera.position.z = 10;
  const text = new THREE.Mesh(new THREE.PlaneGeometry(4, 2));
  text.userData.gfxTextMode = "2d";
  const near = (actual, expected) =>
    assert.ok(Math.abs(actual - expected) < 0.00001, `${actual} should equal ${expected}`);
  const initial = previewTextBounds(text, camera);
  near(initial.left, 0.4);
  near(initial.top, 0.4);
  near(initial.width, 0.2);
  near(initial.height, 0.2);
  const parent = new THREE.Group();
  parent.position.set(2, 1, 0);
  parent.add(text);
  text.scale.x = 2;
  text.rotation.z = Math.PI / 2;
  const transformed = previewTextBounds(text, camera);
  near(transformed.left, 0.55);
  near(transformed.top, 0);
  near(transformed.width, 0.1);
  near(transformed.height, 0.8);
  parent.position.x = 100;
  assert.equal(previewTextBounds(text, camera), undefined);
  parent.position.set(0, 0, 0);
  text.scale.setScalar(1);
  text.rotation.z = 0;
  const perspective = new THREE.PerspectiveCamera(90, 2, 0.1, 100);
  perspective.position.z = 10;
  const projected = previewTextBounds(text, perspective);
  near(projected.left, 0.45);
  near(projected.top, 0.45);
  near(projected.width, 0.1);
  near(projected.height, 0.1);
  text.visible = false;
  assert.equal(previewTextBounds(text, perspective), undefined);
  text.geometry.dispose();
  text.material.dispose();
});

test("Canvas carets follow UTF-16 offsets, multiline text, letter spacing and object transforms", async () => {
  const THREE = await import("three/webgpu");
  const { textCaretLayout, textCaretOffsetAtPoint } = await server.ssrLoadModule("/core/engine/text-caret-layout.ts");
  const { ThreeTextCaret } = await server.ssrLoadModule("/core/engine/three-text-caret.ts");
  const layout = textCaretLayout("AB\n😀C", 1, 1.2, (value) => [...value].length * 0.5, 0.1);
  assert.deepEqual(
    layout.map((position) => position.offset),
    [0, 1, 2, 3, 5, 6],
  );
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.00001);
  near(layout[0].x, -0.55);
  near(layout[0].y, 0.6);
  near(layout[2].x, 0.55);
  near(layout[3].y, -0.6);
  near(layout[4].x, 0.05);
  assert.equal(textCaretOffsetAtPoint(layout, 0.05, -0.6), 5);
  assert.equal(textCaretOffsetAtPoint(layout, -100, 0.6), 0);
  assert.equal(textCaretOffsetAtPoint([], 0, 0), undefined);
  assert.equal(textCaretLayout("", 1, 1.2, () => 0, 0)[0].offset, 0);
  const text = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  text.userData.gfxTextMode = "2d";
  text.geometry.userData.gfxCanvasText = { caretPositions: layout, caretHeight: 1.2, caretColor: 0x123456 };
  text.rotation.z = Math.PI / 2;
  text.position.set(1, 2, 0);
  const caret = new ThreeTextCaret();
  caret.sync(text, 5, true);
  assert.equal(caret.line.parent, text);
  assert.equal(caret.line.visible, true);
  assert.equal(caret.line.material.color.getHex(), 0x123456);
  const positions = caret.line.geometry.getAttribute("position");
  near(positions.getX(0), layout[4].x);
  near(positions.getY(0), layout[4].y - 0.6);
  near(positions.getY(1), layout[4].y + 0.6);
  const camera = new THREE.OrthographicCamera(-10, 10, 5, -5, 0.1, 100);
  camera.position.z = 10;
  const anchor = caret.screenPosition(camera);
  near(anchor.x, 0.61);
  near(anchor.y, 0.295);
  caret.sync(text, 5, false);
  assert.equal(caret.line.visible, false);
  near(caret.screenPosition(camera).x, anchor.x);
  camera.left = -20;
  camera.right = 20;
  camera.updateProjectionMatrix();
  near(caret.screenPosition(camera).x, 0.555);
  camera.left = -10;
  camera.right = 10;
  camera.updateProjectionMatrix();
  text.position.x = 15;
  near(caret.screenPosition(camera).x, 1.31);
  caret.sync();
  assert.equal(caret.line.parent, null);
  assert.equal(caret.screenPosition(camera), undefined);
  caret.dispose();
  text.geometry.dispose();
  text.material.dispose();
});

test("text caret picks use the text plane through transform bounds and transformed text groups", async () => {
  const THREE = await import("three/webgpu");
  const { previewTextCaretOffset } = await server.ssrLoadModule("/core/engine/preview-text-caret.ts");
  const { textCaretLayout } = await server.ssrLoadModule("/core/engine/text-caret-layout.ts");
  const { ThreeTransformHandles } = await server.ssrLoadModule("/core/engine/three-transform-handles.ts");
  const scene = new THREE.Scene();
  const parent = new THREE.Group();
  const root = new THREE.Group();
  root.name = "timeline:text-1";
  const text = new THREE.Mesh(new THREE.PlaneGeometry(4, 3), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  text.userData.gfxTextMode = "2d";
  const positions = textCaretLayout("AB\n😀C", 1, 1.2, (value) => [...value].length * 0.5, 0.1);
  text.geometry.userData.gfxCanvasText = { caretPositions: positions };
  root.add(text);
  parent.add(root);
  scene.add(parent);
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
  camera.position.z = 10;
  camera.updateMatrixWorld(true);
  const picker = new THREE.Raycaster();
  picker.layers.enable(30);
  const handles = new ThreeTransformHandles(scene);
  const pickAt = (position) => {
    const world = text.localToWorld(new THREE.Vector3(position.x, position.y, 0));
    const ndc = world.project(camera);
    picker.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
    return previewTextCaretOffset(root, picker.ray);
  };
  try {
    for (const transformed of [false, true]) {
      if (transformed) {
        parent.position.set(1, -0.5, -2);
        parent.rotation.set(0.2, 0.3, 0.4);
        parent.scale.set(1.5, 0.8, 1);
        text.position.set(0.2, -0.1, 0.05);
        text.rotation.z = -0.2;
        text.scale.set(1.1, 0.9, 1);
      }
      handles.sync(root, camera, 450);
      scene.updateMatrixWorld(true);
      for (const position of positions) {
        assert.equal(pickAt(position), position.offset);
        assert.ok(picker.intersectObject(handles.pickRoot, true).some((hit) => hit.object.userData.gfxTransformBounds));
      }
      assert.equal(pickAt({ x: -10, y: positions[0].y }), 0);
      assert.equal(pickAt({ x: 10, y: positions.at(-1).y }), 6);
    }
    text.visible = false;
    assert.equal(pickAt(positions[1]), undefined);
    text.visible = true;
    const otherClip = new THREE.Group();
    otherClip.add(root);
    assert.equal(previewTextCaretOffset(otherClip, picker.ray), undefined);
  } finally {
    handles.dispose();
    text.geometry.dispose();
    text.material.dispose();
  }
});

test("preview double-click edits live text at the picked caret, cancels drafts and ignores stale or locked picks", async () => {
  const { controller, clip, messages } = await previewController();
  const { createServer } = await import("vite");
  const previewServer = await createServer({
    configFile: false,
    cacheDir: join(cacheDir, "preview-panel"),
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    logLevel: "error",
    plugins: [
      {
        name: "preview-test-runtime",
        enforce: "pre",
        load(id) {},
      },
    ],
  });
  const { EditorProvider } = await previewServer.ssrLoadModule("/core/interface/editor-provider.tsx");
  const renderEditor = (children) => render(React.createElement(EditorProvider, { controller }, children));
  try {
    const { PreviewPanel } = await previewServer.ssrLoadModule("/components/preview-panel.tsx");
    const picks = [];
    controller.engine.pick = async (x, y) => {
      picks.push([x, y]);
      return { clipId: clip.id, textBounds: { left: 0.4, top: 0.4, width: 0.2, height: 0.2 }, textCaretOffset: 3 };
    };
    await renderEditor(React.createElement(PreviewPanel));
    const stage = window.document.querySelector(".preview-stage");
    stage.getBoundingClientRect = () => new window.DOMRect(0, 0, 800, 450);
    const doubleClick = () =>
      React.act(async () =>
        stage.dispatchEvent(new window.MouseEvent("dblclick", { clientX: 400, clientY: 225, bubbles: true })),
      );
    await doubleClick();
    let textarea = window.document.querySelector(".preview-text-input");
    assert.ok(textarea);
    assert.deepEqual(picks, [[0, 0]]);
    assert.equal(textarea.selectionStart, 3);
    assert.equal(textarea.selectionEnd, 3);
    assert.deepEqual(messages.filter((message) => message.type === "text-caret").at(-1), {
      type: "text-caret",
      clipId: clip.id,
      offset: 3,
      visible: true,
    });
    assert.equal(window.getComputedStyle(textarea).width, "1px");
    assert.equal(window.getComputedStyle(textarea).height, "1px");
    const beforePosition = controller.getSnapshot();
    await React.act(async () =>
      controller.engine.receive({
        data: {
          type: "text-caret-position",
          clipId: clip.id,
          offset: textarea.selectionEnd,
          position: { x: 0.75, y: 0.33 },
        },
      }),
    );
    assert.equal(textarea.style.left, "75%");
    assert.equal(textarea.style.top, "33%");
    assert.equal(controller.getSnapshot(), beforePosition);
    controller.engine.pick = async () => ({ clipId: clip.id, textCaretOffset: 2 });
    await React.act(async () =>
      window.document
        .querySelector(".preview-text-editor")
        .dispatchEvent(
          new window.MouseEvent("pointerdown", { clientX: 350, clientY: 225, bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(textarea.selectionStart, 2);
    assert.equal(textarea.selectionEnd, 2);
    await React.act(async () =>
      controller.engine.receive({
        data: { type: "text-caret-position", clipId: clip.id, offset: 2, position: { x: 0.4, y: 0.6 } },
      }),
    );
    assert.equal(textarea.style.left, "40%");
    assert.equal(textarea.style.top, "60%");
    await inputValue(textarea, "Live text");
    assert.equal(
      messages.filter((message) => message.type === "timeline-patch").at(-1).patch.upserts[0].sceneObject.geometry.text,
      "Live text",
    );
    assert.equal(controller.getSnapshot().clips[0].text, "Original");
    assert.equal(controller.textCaretListeners.size, 1);
    await React.act(async () =>
      textarea.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    assert.equal(window.document.querySelector(".preview-text-input"), null);
    assert.equal(controller.textCaretListeners.size, 0);
    assert.equal(controller.getSnapshot().clips[0].text, "Original");
    await doubleClick();
    textarea = window.document.querySelector(".preview-text-input");
    await inputValue(textarea, "Applied");
    await React.act(async () =>
      textarea.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })),
    );
    assert.equal(controller.getSnapshot().clips[0].text, "Applied");
    assert.equal(window.document.querySelector(".preview-text-input"), null);

    let resolvePick;
    controller.engine.pick = () =>
      new Promise((resolve) => {
        resolvePick = resolve;
      });
    await doubleClick();
    await React.act(async () => controller.setTime(1));
    await React.act(async () => resolvePick({ clipId: clip.id }));
    assert.equal(window.document.querySelector(".preview-text-input"), null);
    controller.engine.pick = async () => ({ clipId: clip.id });
    await React.act(async () => controller.updateClip(clip.id, { locked: true }));
    await doubleClick();
    assert.equal(window.document.querySelector(".preview-text-input"), null);
    assert.equal(window.document.querySelector(".preview-text-edit-button"), null);
  } finally {
    await renderEditor(null);
    await previewServer.close();
  }
});

test("Fluent portals inherit the theme without covering the editor viewport", async () => {
  await render(React.createElement(Portal, null, React.createElement("div", { id: "overlay-content" })));
  const provider = window.document.querySelector("#main > .app-provider");
  const portal = window.document.querySelector("[data-portal-node]");
  assert.ok(provider);
  assert.ok(portal?.contains(window.document.getElementById("overlay-content")));
  assert.equal(window.getComputedStyle(provider).height, "100%");
  assert.notEqual(window.getComputedStyle(portal).height, "100%");
  assert.notEqual(window.getComputedStyle(portal).width, "100%");
  assert.equal(provider.lang, "ja");
});

test("numeric inputs preserve zero, input refs, focus, and native change values", async () => {
  const ref = React.createRef();
  let nextValue;
  await render(
    React.createElement(fields.Input, {
      ref,
      type: "number",
      value: 0,
      name: "width",
      "aria-label": "Width",
      onChange: (event) => {
        nextValue = Number(event.target.value);
      },
    }),
  );
  assert.equal(ref.current.tagName, "INPUT");
  assert.equal(ref.current.value, "0");
  assert.equal(ref.current.name, "width");
  ref.current.focus();
  assert.equal(window.document.activeElement, ref.current);
  await inputValue(ref.current, "1280");
  assert.equal(nextValue, 1280);
});

test("selects and textareas keep native refs, form semantics, and change handlers", async () => {
  const selectRef = React.createRef();
  const textareaRef = React.createRef();
  const changes = [];
  await render(
    React.createElement(
      "form",
      null,
      React.createElement(
        fields.Select,
        { ref: selectRef, name: "format", defaultValue: "mp4", onChange: (event) => changes.push(event.target.value) },
        React.createElement("option", { value: "mp4" }, "MP4"),
        React.createElement("option", { value: "webm" }, "WebM"),
      ),
      React.createElement(fields.Textarea, {
        ref: textareaRef,
        name: "text",
        defaultValue: "first\nsecond",
        onChange: (event) => changes.push(event.target.value),
      }),
    ),
  );
  assert.equal(selectRef.current.tagName, "SELECT");
  assert.equal(selectRef.current.value, "mp4");
  assert.equal(textareaRef.current.tagName, "TEXTAREA");
  assert.equal(textareaRef.current.value, "first\nsecond");
  await React.act(async () => {
    selectRef.current.value = "webm";
    selectRef.current.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await inputValue(textareaRef.current, "updated");
  assert.deepEqual(changes, ["webm", "updated"]);
});

test("Fluent checkboxes and sliders preserve editor values and native events", async () => {
  const changes = [];
  await render(
    React.createElement(
      "div",
      null,
      React.createElement(fields.Checkbox, {
        defaultChecked: false,
        label: "Enabled",
        onChange: (event) => changes.push(event.target.checked),
      }),
      React.createElement(Slider, {
        defaultValue: -12,
        min: -60,
        max: 12,
        step: 0.5,
        "aria-label": "Gain",
        onChange: (event) => changes.push(Number(event.target.value)),
      }),
    ),
  );
  const checkbox = window.document.querySelector('input[type="checkbox"]');
  const slider = window.document.querySelector('input[type="range"]');
  assert.equal(slider.value, "-12");
  assert.equal(slider.step, "0.5");
  await React.act(async () => checkbox.click());
  await inputValue(slider, "-6.5");
  assert.deepEqual(changes, [true, -6.5]);
});

test("action buttons do not submit forms implicitly and disabled actions stay disabled", async () => {
  let clicks = 0;
  let submits = 0;
  await render(
    React.createElement(
      "form",
      {
        onSubmit: (event) => {
          event.preventDefault();
          submits++;
        },
      },
      React.createElement(Button, { onClick: () => clicks++ }, "Action"),
      React.createElement(Button, { disabled: true, onClick: () => clicks++ }, "Disabled"),
      React.createElement(Button, { type: "submit" }, "Confirm"),
    ),
  );
  const buttons = window.document.querySelectorAll("#main button");
  await React.act(async () => {
    buttons[0].click();
    buttons[1].click();
  });
  assert.equal(clicks, 1);
  assert.equal(submits, 0);
  await React.act(async () => buttons[2].click());
  assert.equal(submits, 1);
});

test("the transport exposes all eight actions without a fixed-width clipping region", async () => {
  const { TimelineTransport } = await server.ssrLoadModule("/components/timeline-transport.tsx");
  const calls = [];
  const props = {
    duration: 15,
    durationLabel: "00:00:15",
    playing: false,
    loopPlayback: false,
    onSeek: (value) => calls.push(["seek", value]),
    onNudge: (value) => calls.push(["nudge", value]),
    onTogglePlayback: () => calls.push(["play"]),
    onToggleLoop: () => calls.push(["loop"]),
    onPreviewAction: (value) => calls.push(["preview", value]),
  };
  await render(React.createElement(TimelineTransport, props, React.createElement("time", null, "00:00:00")));
  const pillStyle = window.getComputedStyle(window.document.querySelector(".timeline-transport-pill"));
  assert.equal(pillStyle.paddingLeft, "11px");
  assert.equal(pillStyle.paddingRight, "11px");
  const buttons = [...window.document.querySelectorAll(".timeline-transport-pill button")];
  assert.equal(buttons.length, 8);
  assert.ok(buttons.every((button) => button.getAttribute("aria-label") && button.querySelector("svg")));
  assert.ok(buttons.every((button) => window.getComputedStyle(button).minWidth === "28px"));
  await React.act(async () => buttons[0].focus());
  assert.equal(window.document.activeElement, buttons[0]);
  // Happy DOM has no :hover/:focus-within layout. Inspect the expansion rule
  // while exercising the actual controls and their focus/handlers below.
  const expansionRule = [...window.document.styleSheets]
    .flatMap((sheet) => [...sheet.cssRules])
    .find((rule) => rule.selectorText?.includes(".timeline-transport-pill:focus-within .timeline-pill-expanded"));
  assert.equal(expansionRule.style.width, "max-content");
  assert.equal(expansionRule.style.opacity, "1");
  for (const button of buttons) await React.act(async () => button.click());
  assert.deepEqual(calls, [
    ["seek", 0],
    ["nudge", -1],
    ["play"],
    ["nudge", 1],
    ["seek", 15],
    ["loop"],
    ["preview", "popout"],
    ["preview", "fullscreen"],
  ]);
  await render(
    React.createElement(
      TimelineTransport,
      { ...props, playing: true, loopPlayback: true },
      React.createElement("time", null, "00:00:01"),
    ),
  );
  assert.ok(window.document.querySelector('button[aria-label="一時停止"]'));
  assert.equal(
    window.document.querySelector('button[aria-label="出力範囲をループ"]').getAttribute("aria-pressed"),
    "true",
  );
});

test("the font combobox filters fonts and selects their stable IDs through its portal", async () => {
  const { FontPicker } = await server.ssrLoadModule("/components/font-picker.tsx");
  const changes = [];
  let opens = 0;
  const fonts = [
    { postscriptName: "Alpha-Regular", family: "Alpha", style: "Regular", source: "local" },
    { postscriptName: "Beta-Regular", family: "Beta", style: "Regular", source: "google" },
  ];
  await render(
    React.createElement(FontPicker, {
      fonts,
      value: "Alpha-Regular",
      onChange: (value) => changes.push(value),
      onOpen: () => opens++,
      loadPreview: async () => undefined,
    }),
  );
  const combobox = window.document.querySelector('[role="combobox"]');
  assert.equal(combobox.value, "Alpha Regular");
  await React.act(async () => {
    combobox.focus();
    combobox.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  assert.equal(opens, 1);
  await inputValue(combobox, "Beta");
  assert.equal(window.document.querySelectorAll('[role="option"]').length, 1);
  const option = window.document.querySelector('[data-font-id="Beta-Regular"]');
  assert.ok(option.closest("[data-portal-node]"));
  await React.act(async () => option.click());
  assert.deepEqual(changes, ["Beta-Regular"]);
  assert.equal(combobox.getAttribute("aria-expanded"), "false");
});

test("preview tabs keep fixed positions, equal label metrics, and a separate close action", async () => {
  const { Tab, TabList } = await import("@fluentui/react-components");
  let closed = 0;
  function PreviewTabs() {
    const [selected, setSelected] = React.useState("inspector");
    const icon = React.createElement("svg", { viewBox: "0 0 16 16" });
    return React.createElement(
      "section",
      { className: "preview-panel" },
      React.createElement(
        TabList,
        {
          className: "preview-tabs",
          size: "small",
          selectedValue: selected,
          onTabSelect: (_, data) => setSelected(data.value),
        },
        React.createElement(
          "div",
          { className: "preview-tab-object preview-tab-composite" },
          React.createElement(Tab, { value: "inspector", icon, className: "preview-tab" }, "Inspector"),
        ),
        React.createElement(
          "div",
          { className: "preview-tab-object preview-tab-camera" },
          React.createElement(Tab, { value: "camera", icon, className: "preview-tab" }, "Camera"),
        ),
        React.createElement(
          "div",
          { className: "preview-tab-object" },
          React.createElement(Tab, { value: "clip", className: "preview-tab" }, "A long clip name.jpg"),
          React.createElement(
            Button,
            { size: "icon", variant: "ghost", "aria-label": "Close clip", onClick: () => closed++ },
            "×",
          ),
        ),
      ),
    );
  }
  await render(React.createElement(PreviewTabs));
  const inspector = window.document.querySelector('.preview-tabs [value="inspector"]');
  const camera = window.document.querySelector('.preview-tabs [value="camera"]');
  const tabList = window.document.querySelector(".preview-tabs");
  assert.ok([...tabList.children].every((child) => child.matches("div.preview-tab-object")));
  const metrics = () => {
    assert.equal(window.getComputedStyle(inspector.parentElement).position, "sticky");
    assert.equal(window.getComputedStyle(inspector.parentElement).width, "108px");
    assert.equal(window.getComputedStyle(camera.parentElement).position, "sticky");
    assert.equal(window.getComputedStyle(camera.parentElement).left, "108px");
    for (const tab of window.document.querySelectorAll('.preview-tab[aria-selected="false"]')) {
      const label = tab.querySelector(".fui-Tab__content");
      const reserved = tab.querySelector(".fui-Tab__content--reserved-space");
      assert.equal(window.getComputedStyle(reserved).fontSize, window.getComputedStyle(label).fontSize);
      assert.equal(window.getComputedStyle(reserved).lineHeight, window.getComputedStyle(label).lineHeight);
      assert.equal(window.getComputedStyle(reserved).visibility, "hidden");
    }
  };
  metrics();
  await React.act(async () => camera.click());
  assert.equal(camera.getAttribute("aria-selected"), "true");
  metrics();
  const close = window.document.querySelector('[aria-label="Close clip"]');
  assert.equal(close.closest('[role="tab"]'), null);
  assert.equal(window.getComputedStyle(close).minWidth, "20px");
  await React.act(async () => close.click());
  assert.equal(closed, 1);
  assert.equal(camera.getAttribute("aria-selected"), "true");
});

test("history retains changed fields, shares immutable data, and preserves Undo/Redo", async () => {
  const { controller } = await previewController();
  const background = controller.state.background;
  const clips = controller.state.clips;
  const originalName = controller.state.projectName;
  controller.update({ projectName: "Memory audit" });
  assert.deepEqual(Object.keys(controller.undoStack[0]), ["projectName"]);
  assert.equal(controller.historySnapshot().clips, clips);
  assert.equal(controller.historySnapshot().background, background);
  controller.undo();
  assert.equal(controller.state.projectName, originalName);
  controller.redo();
  assert.equal(controller.state.projectName, "Memory audit");
  assert.equal(controller.state.background, background);
  // A single oversized edit cannot create an unbounded history entry.
  controller.state = { ...controller.state, clips: [{ ...clips[0], text: "x".repeat(17 * 1024 * 1024) }] };
  controller.lastHistorySignature = "";
  controller.update({ clips: [] });
  assert.equal(controller.undoStack.length, 0);
  assert.equal(controller.state.canUndo, false);
});

test("new project clears files, fonts, plugins, clipboard and history without replacing the canvas connection", async () => {
  const { controller, messages } = await previewController();
  const engine = controller.engine;
  const file = new File(["media"], "media.mp4");
  controller.runtimeFiles.set("old", file);
  engine.registerMediaFile("old", file, "video");
  controller.runtimeReadyAssetIds.add("old");
  controller.fonts.registeredFonts.add("old-font");
  controller.plugins.pluginDirectories.set("old-plugin", {});
  controller.memoryClipboard = { clips: controller.state.clips };
  controller.update({ projectName: "Old project" });
  controller.createNewProject();
  assert.equal(controller.engine, engine);
  assert.equal(controller.runtimeFiles.size, 0);
  assert.equal(engine.mediaFiles.size, 0);
  assert.equal(controller.runtimeReadyAssetIds.size, 0);
  assert.equal(controller.fonts.registeredFonts.size, 0);
  assert.equal(controller.plugins.pluginDirectories.size, 0);
  assert.equal(controller.memoryClipboard, null);
  assert.equal(controller.undoStack.length, 0);
  assert.equal(controller.redoStack.length, 0);
  assert.equal(controller.state.canUndo, false);
  assert.equal(controller.state.canRedo, false);
  assert.ok(messages.some((message) => message.type === "project-reset"));
});

test("a file-handle read started in the old project cannot register into the new one", async () => {
  const { controller, messages } = await previewController();
  let finishRead;
  controller.state = {
    ...controller.state,
    assets: [
      {
        id: "old",
        kind: "video",
        name: "old.mp4",
        handle: {
          getFile: () =>
            new Promise((resolve) => {
              finishRead = resolve;
            }),
        },
      },
    ],
  };
  const pending = controller.ensureAssetRuntime("old");
  controller.createNewProject();
  finishRead(new File(["x"], "old.mp4"));
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(controller.runtimeFiles.size, 0);
  assert.ok(!messages.some((message) => message.type === "inspect-media"));
});

test("engine reset rejects pending requests and closes stale thumbnail results", async () => {
  const { EngineClient } = await server.ssrLoadModule("/core/interface/engine-client.ts");
  const received = [];
  const client = new EngineClient(
    () => {
      throw new Error("No worker in this test");
    },
    (message) => received.push(message),
  );
  const pending = client.inspectMedia(new File(["x"], "a.mp4"), "a");
  client.resetProject();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(client.pending.size, 0);
  assert.equal(client.mediaFiles.size, 0);
  let closed = 0;
  client.receive({
    data: {
      type: "media-thumbnail",
      generation: 0,
      requestId: "old",
      bitmap: {
        close() {
          closed++;
        },
      },
    },
  });
  assert.equal(closed, 1);
  assert.equal(received.length, 0);
  assert.equal(client.outbox[0].message.type, "project-reset");
});

test("ordinary font previews obey the same byte and entry limits as variable previews", async () => {
  const { controller } = await previewController();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "FontFace");
  const fontsDescriptor = Object.getOwnPropertyDescriptor(document, "fonts");
  const faces = new Set();
  Object.defineProperty(document, "fonts", { configurable: true, value: faces });
  Object.defineProperty(globalThis, "FontFace", {
    configurable: true,
    value: class {
      async load() {
        return this;
      }
    },
  });
  try {
    for (let index = 0; index < 80; index++) {
      const id = `font-${index}`;
      controller.fonts.fontEntries.set(id, { blob: async () => new Blob(["font"]) });
      await controller.loadFontPreview(id);
    }
    assert.equal(faces.size, 64);
    assert.equal(controller.fonts.fontPreviewFaces.size, 64);
    controller.createNewProject();
    assert.equal(faces.size, 0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "FontFace", descriptor);
    else delete globalThis.FontFace;
    if (fontsDescriptor) Object.defineProperty(document, "fonts", fontsDescriptor);
    else delete document.fonts;
  }
});

test("export registers future disk-backed files without opening preview decoders", async () => {
  const { controller, messages } = await previewController();
  const file = new File(["video"], "future.mp4");
  controller.state = {
    ...controller.state,
    clips: [
      { id: "future-clip", assetId: "future", kind: "video", start: 20, duration: 5, offset: 0, name: "Future", y: 0 },
    ],
    assets: [
      {
        id: "future",
        kind: "video",
        name: file.name,
        hasAudio: false,
        handle: {
          async getFile() {
            return file;
          },
        },
      },
    ],
  };
  let exports = 0;
  controller.engine.exportVideo = async () => {
    exports++;
    assert.equal(controller.engine.mediaFiles.get("future").file, file);
    return { buffer: new ArrayBuffer(0), mimeType: "video/mp4" };
  };
  await controller.exportVideo();
  assert.equal(exports, 1);
  assert.equal(controller.state.exportStatus, "done");
  assert.ok(!messages.some((message) => message.type === "inspect-media"));
});

test("editor providers isolate subscriptions and selectors follow changed component props", async () => {
  const { EditorProvider } = await server.ssrLoadModule("/core/interface/editor-provider.tsx");
  const { useEditor } = await server.ssrLoadModule("/core/interface/use-editor.ts");
  const stores = ["first", "second"].map((name) => {
    const listeners = new Set();
    const snapshot = { values: [`${name}-a`, `${name}-b`] };
    return {
      listeners,
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  });
  function Selection({ index }) {
    const { state } = useEditor((state) => state.values[index]);
    return React.createElement("output", { id: "selected-value" }, state);
  }
  const show = (store, index) =>
    render(React.createElement(EditorProvider, { controller: store }, React.createElement(Selection, { index })));
  await show(stores[0], 0);
  assert.equal(window.document.querySelector("#selected-value").textContent, "first-a");
  await show(stores[0], 1);
  assert.equal(window.document.querySelector("#selected-value").textContent, "first-b");
  await show(stores[1], 1);
  assert.equal(window.document.querySelector("#selected-value").textContent, "second-b");
  assert.equal(stores[0].listeners.size, 0);
  assert.equal(stores[1].listeners.size, 1);
  await render(null);
  assert.equal(stores[1].listeners.size, 0);
});

test("editor runtime construction has no startup I/O and disposal is idempotent", async () => {
  const { createEditorRuntime } = await server.ssrLoadModule("/core/runtime.ts");
  const originalFetch = globalThis.fetch;
  let requests = 0,
    workers = 0;
  globalThis.fetch = () => {
    requests++;
    throw new Error("Unexpected startup fetch");
  };
  try {
    const runtime = createEditorRuntime(() => {
      workers++;
      throw new Error("Unexpected startup Worker");
    });
    const second = createEditorRuntime(() => {
      workers++;
      throw new Error("Unexpected startup Worker");
    });
    assert.notEqual(runtime.controller.getSnapshot(), second.controller.getSnapshot());
    assert.equal(requests, 0);
    assert.equal(workers, 0);
    runtime.dispose();
    runtime.dispose();
    second.dispose();
    assert.throws(() => runtime.start(), /disposed/);
    assert.equal(workers, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("module panel and effect stack create, edit and preserve module contributions", async () => {
  const { controller } = await previewController();
  const { EditorProvider } = await server.ssrLoadModule("/core/interface/editor-provider.tsx");
  const { ModulePanel } = await server.ssrLoadModule("/components/plugin-panel.tsx");
  const { EffectStack } = await server.ssrLoadModule("/components/inspector/effect-stack.tsx");
  controller.updateRuntime({
    plugins: [
      {
        id: "example",
        name: "Example",
        entry: "index.js",
        status: "active",
        moduleCount: 1,
        objects: [{ id: "panel", name: "Panel", parameters: { width: { default: 2, label: "Width", min: 1 } } }],
        effects: [
          {
            id: "gain",
            name: "Gain",
            parameters: { amount: { default: 100, label: "Gain amount", min: 0, max: 200 } },
          },
        ],
      },
    ],
  });
  const renderEditor = (children) => render(React.createElement(EditorProvider, { controller }, children));
  try {
    await renderEditor(React.createElement(ModulePanel));
    assert.equal(window.document.querySelector(".plugin-panel-heading h2").textContent, "モジュール");
    const addObject = [...window.document.querySelectorAll(".plugin-card button")].find((button) =>
      button.textContent.includes("Panel"),
    );
    await React.act(async () => addObject.click());
    const object = controller.getSnapshot().clips.find((clip) => clip.geometry?.kind === "module");
    assert.deepEqual(object.geometry.module, { moduleId: "example", exportId: "panel" });
    assert.deepEqual(object.geometry.params, { width: 2 });
    const renderStack = () =>
      renderEditor(
        React.createElement(EffectStack, {
          clipId: object.id,
          effects: controller.getSnapshot().clips.find((clip) => clip.id === object.id).effects ?? [],
        }),
      );
    await renderStack();
    const select = window.document.querySelector(".effect-add-row select");
    const option = [...select.options].find((option) => option.textContent === "Gain");
    assert.ok(option);
    await React.act(async () => {
      select.value = option.value;
      select.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    await React.act(async () =>
      window.document.querySelector('.effect-add-row button[aria-label="効果を追加"]').click(),
    );
    await renderStack();
    const effect = controller.getSnapshot().clips.find((clip) => clip.id === object.id).effects[0];
    assert.equal(effect.kind, "module");
    assert.deepEqual(effect.module, { moduleId: "example", exportId: "gain" });
    const amount = window.document.querySelector(".effect-params .number-field input");
    assert.equal(amount.min, "0");
    assert.equal(amount.max, "200");
    await inputValue(amount, "50");
    assert.equal(controller.getSnapshot().clips.find((clip) => clip.id === object.id).effects[0].params.amount, 50);
    assert.throws(() => controller.updateEffect(object.id, effect.id, { params: { typo: 1 } }));
    const { createProjectDocument, decodeProjectDocument } = await server.ssrLoadModule(
      "/core/project/project-document.ts",
    );
    const restored = decodeProjectDocument(createProjectDocument({ ...controller.getSnapshot(), name: "Modules" }));
    assert.deepEqual(restored.clips.find((clip) => clip.id === object.id).effects[0].params, { amount: 50 });
    await React.act(async () => controller.removeModule("example"));
    assert.deepEqual(
      controller.getSnapshot().clips.find((clip) => clip.id === object.id).geometry.module,
      object.geometry.module,
    );
  } finally {
    await render(null);
    controller.dispose();
  }
});

test("module-owned property schemas drive typed object editors and built-in geometry edits", async () => {
  const { controller } = await previewController();
  const { EditorProvider } = await server.ssrLoadModule("/core/interface/editor-provider.tsx");
  const { SelectedClipProperties } = await server.ssrLoadModule("/components/inspector/selected-clip-properties.tsx");
  controller.updateRuntime({
    plugins: [
      {
        id: "typed",
        name: "Typed",
        entry: "index.js",
        status: "active",
        moduleCount: 1,
        objects: [
          {
            id: "panel",
            name: "Typed panel",
            properties: {
              width: { type: "number", label: "Module width", default: 2, min: 1, max: 10 },
              caption: { type: "string", label: "Module caption", default: "Initial" },
              active: { type: "boolean", label: "Module active", default: true },
              mode: {
                type: "select",
                label: "Module mode",
                default: "solid",
                options: [
                  { value: "solid", label: "Solid" },
                  { value: "wire", label: "Wire" },
                ],
              },
            },
          },
        ],
      },
    ],
  });
  try {
    controller.addModuleObject("typed", "panel");
    const id = controller.getSnapshot().selectedClipId;
    const object = () => controller.getSnapshot().clips.find((clip) => clip.id === id);
    assert.deepEqual(object().geometry.values, { width: 2, caption: "Initial", active: true, mode: "solid" });
    const renderProperties = (id) =>
      render(
        React.createElement(
          EditorProvider,
          { controller },
          React.createElement(SelectedClipProperties, {
            controller,
            state: controller.getSnapshot(),
            selected: controller.getSnapshot().clips.find((clip) => clip.id === id),
          }),
        ),
      );
    await renderProperties(id);
    const width = [...window.document.querySelectorAll(".module-property-fields .number-field")]
      .find((label) => label.textContent.includes("Module width"))
      .querySelector("input");
    await inputValue(width, "4");
    await inputValue(window.document.querySelector('input[aria-label="Module caption"]'), "Edited caption");
    const active = [...window.document.querySelectorAll(".module-property-fields .checkbox-field")]
      .find((label) => label.textContent.includes("Module active"))
      .querySelector("input");
    await React.act(async () => active.click());
    const mode = window.document.querySelector('select[aria-label="Module mode"]');
    await React.act(async () => {
      mode.value = "wire";
      mode.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    assert.deepEqual(object().geometry.values, { width: 4, caption: "Edited caption", active: false, mode: "wire" });
    assert.throws(() => controller.updateObjectProperty(id, "width", 0));
    assert.throws(() => controller.updateObjectProperty(id, "unknown", 1));
    const { createProjectDocument, decodeProjectDocument } = await server.ssrLoadModule(
      "/core/project/project-document.ts",
    );
    const document = decodeProjectDocument(
      createProjectDocument({ ...controller.getSnapshot(), name: "Typed properties" }),
    );
    assert.deepEqual(document.clips.find((clip) => clip.id === id).geometry.values, object().geometry.values);
    controller.addGeometryObject("box");
    const boxId = controller.getSnapshot().selectedClipId;
    await renderProperties(boxId);
    const boxWidth = [...window.document.querySelectorAll(".module-property-fields .number-field")]
      .find((label) => label.querySelector("span")?.textContent === "幅")
      .querySelector("input");
    await inputValue(boxWidth, "3.5");
    assert.deepEqual(
      controller.getSnapshot().clips.find((clip) => clip.id === boxId).geometry.args,
      [3.5, 2, 0.5, 1, 1, 1],
    );
  } finally {
    await render(null);
    controller.dispose();
  }
});
