import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readdir } from "node:fs/promises";
import * as THREE from "three/webgpu";
import { vec4 } from "three/tsl";
import { createModuleLoader } from "./helpers/module-loader.mjs";

const loader = await createModuleLoader();
after(() => loader.close());
const { readModuleManifest, validateModuleDefinition, moduleParameterValues } = await loader.import(
  "/core/modules/module-validation.ts",
);
const { resolveModuleEntry, readModulePackage } = await loader.import("/core/plugins/plugin-package.ts");
const { RendererModuleRuntime } = await loader.import("/core/engine/renderer-plugin-runtime.ts");
const { ThreeSceneCore } = await loader.import("/core/engine/three-scene-core.ts");
const { applyClipEffectNodes } = await loader.import("/core/engine/clip-effect-nodes.ts");
const { createFilterRegionNodeCache } = await loader.import("/core/engine/filter-region-nodes.ts");
const { OwnedResources } = await loader.import("/core/engine/owned-resources.ts");

const bundle = (definition, manifest) => ({
  id: "example",
  name: "Example",
  entry: "index.js",
  moduleCount: 1,
  code: `const __gfxutlPluginExports = { default: ${definition} };`,
  manifest,
});
function runtime(scene = new THREE.Scene()) {
  return new RendererModuleRuntime({ context: () => ({ scene }), requestRender() {}, state() {} });
}
const moduleDefinition = `{
  apiVersion: 1,
  objects: [{
    id: "panel", name: "Panel", parameters: { width: { default: 2, label: "Width", min: 1 } },
    createGeometry(spec, resolve, { three }) { return new three.BoxGeometry(spec.params.width, 1, 0.1); },
    createObject({ object, api, own }) {
      own({ dispose() { globalThis.__moduleTest.objects++; } });
      const root = new api.three.Group(); root.add(object); return root;
    }
  }],
  effects: [{
    id: "gain", name: "Gain", parameters: { amount: { default: 100, min: 0, max: 200 } },
    apply({ input, params, scalar, api, own }) {
      globalThis.__moduleTest.calls.push({ input, amount: params.amount });
      own({ dispose() { globalThis.__moduleTest.effects++; } });
      return api.tsl.vec4(input.rgb.mul(scalar("amount", 100).div(100)), input.a);
    }
  }]
}`;

function mockDirectory(files) {
  const file = (name) => ({
    name,
    kind: "file",
    async getFile() {
      return new File([files[name]], name);
    },
  });
  return {
    name: "example",
    async getFileHandle(name) {
      if (!(name in files)) throw new Error("missing");
      return file(name);
    },
    async *values() {
      for (const name of Object.keys(files)) yield file(name);
    },
  };
}

test("module entry and manifest survive local and CDN package loading", async () => {
  const manifest = { apiVersion: 1, entry: "./index.ts", capabilities: ["object", "effect"] };
  assert.equal(resolveModuleEntry({ gfxutl: manifest, module: "other.js" }), "index.ts");
  assert.equal(resolveModuleEntry({ gfxutl: { renderer: "./legacy.js" } }), "legacy.js");
  assert.equal(
    resolveModuleEntry({ exports: { ".": { browser: "./browser.js", import: "./index.js" } } }),
    "browser.js",
  );
  const files = {
    "package.json": JSON.stringify({ name: "example", gfxutl: manifest }),
    "index.ts": `export default ${moduleDefinition}`,
  };
  const local = await readModulePackage(mockDirectory(files));
  assert.deepEqual(local.manifest, manifest);
  assert.equal(local.entry, "index.ts");
  const { readGitHubModulePackage } = await loader.import("/core/plugins/plugin-cdn.ts");
  const remote = await readGitHubModulePackage(
    { kind: "github", repository: "owner/example", ref: "v1", path: "" },
    {
      fetch: async (url) => {
        const name = new URL(url).pathname.split("/").at(-1);
        return new Response(files[name] ?? "missing", { status: name in files ? 200 : 404 });
      },
    },
  );
  assert.deepEqual(remote.manifest, local.manifest);
  assert.equal(remote.entry, local.entry);
});

test("malformed manifests, exports, duplicate IDs and parameters fail before activation", async () => {
  for (const manifest of [
    null,
    [],
    { apiVersion: 2 },
    { entry: " " },
    { entry: 2 },
    { capabilities: ["object", "object"] },
    { capabilities: ["unknown"] },
    { typo: true },
  ])
    assert.throws(() => readModuleManifest(manifest));
  assert.deepEqual(readModuleManifest({ renderer: "index.js" }), { renderer: "index.js" });
  const effect = { id: "gain", name: "Gain", apply: (context) => context.input };
  for (const definition of [
    null,
    {},
    { apiVersion: 2, effects: [effect] },
    { apiVersion: 1, effects: [effect, effect] },
    { apiVersion: 1, effects: [{ ...effect, apply: 2 }] },
    { apiVersion: 1, effects: [{ ...effect, parameters: { amount: { default: NaN } } }] },
    { apiVersion: 1, effects: [{ ...effect, parameters: { amount: { default: 3, max: 2 } } }] },
  ])
    assert.throws(() => validateModuleDefinition(definition));
  assert.throws(
    () => validateModuleDefinition({ apiVersion: 1, effects: [effect] }, { capabilities: ["object"] }),
    /capabilities/,
  );
  assert.deepEqual(moduleParameterValues({ amount: { default: 100 } }), { amount: 100 });
  assert.throws(() => moduleParameterValues({ amount: { default: 100 } }, { typo: 1 }));
  assert.throws(() => moduleParameterValues({ amount: { default: 100 } }, { amount: Infinity }));
  const engine = runtime();
  const invalid = await engine.load(
    bundle(`{ apiVersion: 2, activate() { throw new Error("should not activate"); } }`),
  );
  assert.equal(invalid.status, "error");
  assert.match(invalid.error, /apiVersion/);
  assert.equal(engine.registry.effect({ moduleId: "example", exportId: "gain" }), undefined);
});

test("all 25 built-in default exports implement the module contract and retain their object identities", async () => {
  const files = (await readdir(new URL("../core/modules/built-in-objects", import.meta.url), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && entry.name !== "shared")
    .map((entry) => entry.name);
  assert.equal(files.length, 25);
  const { loadBuiltInObjectModule } = await loader.import("/core/modules/built-in-objects/loader.ts");
  for (const file of files) {
    const { default: definition } = await loader.import(`/core/modules/built-in-objects/${file}/index.ts`);
    validateModuleDefinition(definition);
    assert.equal(definition.objects.length, 1);
    const object = definition.objects[0];
    assert.equal(await loadBuiltInObjectModule(object.id), object);
    const geometry = new THREE.BoxGeometry(),
      material = new THREE.MeshBasicMaterial();
    const mesh = object.createObject({ geometry, material });
    assert.ok(mesh instanceof THREE.Mesh);
    assert.equal(mesh.userData.gfxBuiltInObject, object.id);
    geometry.dispose();
    material.dispose();
  }
  const core = new ThreeSceneCore(new THREE.Scene());
  const box = await core.upsert({ id: "box", geometry: { id: "geometry", kind: "box" } });
  assert.equal(box.constructor.name, "BoxObject");
  core.dispose();
});

test("object factories, ordered stack effects and resources follow module reload and removal", async () => {
  globalThis.__moduleTest = { objects: 0, effects: 0, calls: [] };
  const scene = new THREE.Scene(),
    engine = runtime(scene);
  const core = new ThreeSceneCore(scene, undefined, engine.registry);
  const info = await engine.load(bundle(moduleDefinition, { capabilities: ["object", "effect"] }));
  assert.equal(info.status, "active");
  assert.equal(info.objects[0].id, "panel");
  assert.equal(info.effects[0].parameters.amount.default, 100);
  assert.doesNotThrow(() => structuredClone(info));
  const reference = { moduleId: "example", exportId: "panel" };
  const spec = { id: "object", geometry: { id: "geometry", kind: "module", module: reference, params: { width: 3 } } };
  const resources = new OwnedResources();
  try {
    const root = await core.upsert(spec);
    assert.ok(root instanceof THREE.Group);
    assert.equal(root.children[0].geometry.parameters.width, 3);
    const material = root.children[0].material;
    let materialDisposals = 0;
    material.addEventListener("dispose", () => materialDisposals++);
    assert.equal(await core.upsert(spec), root);
    const input = vec4(1, 1, 1, 1);
    const effect = {
      id: "first",
      name: "Gain",
      enabled: true,
      kind: "module",
      module: { moduleId: "example", exportId: "gain" },
      params: { amount: 50 },
    };
    const result = applyClipEffectNodes({
      modules: engine.registry,
      resources,
      input,
      sample: () => input,
      filterMasks: createFilterRegionNodeCache(),
      effects: [
        effect,
        { ...effect, id: "disabled", enabled: false },
        { id: "brightness", kind: "brightness", name: "Brightness", enabled: true, params: { amount: 5 } },
        { ...effect, id: "last", params: {} },
      ],
    });
    assert.ok(result.isNode);
    assert.deepEqual(
      globalThis.__moduleTest.calls.map((call) => call.amount),
      [50, 100],
    );
    assert.equal(globalThis.__moduleTest.calls[0].input, input);
    assert.notEqual(globalThis.__moduleTest.calls[1].input, input);
    resources.dispose();
    assert.equal(globalThis.__moduleTest.effects, 2);
    assert.equal((await engine.load(bundle(moduleDefinition))).status, "active");
    const reloaded = await core.upsert(spec);
    assert.notEqual(reloaded, root);
    assert.equal(globalThis.__moduleTest.objects, 1);
    assert.equal(materialDisposals, 1);
    await engine.unload("example");
    const missing = await core.upsert(spec);
    assert.equal(missing.children.length, 0);
    assert.equal(scene.children.length, 0);
    assert.equal(globalThis.__moduleTest.objects, 2);
    assert.equal(
      applyClipEffectNodes({
        modules: engine.registry,
        input,
        sample: () => input,
        filterMasks: createFilterRegionNodeCache(),
        effects: [effect],
      }),
      input,
    );
    await engine.load(bundle(moduleDefinition));
    assert.equal((await core.upsert(spec)).children[0].geometry.parameters.width, 3);
  } finally {
    core.dispose();
    resources.dispose();
    await engine.clear();
    delete globalThis.__moduleTest;
  }
});

test("failed activation removes contributions and releases module-owned resources", async () => {
  globalThis.__moduleFailed = 0;
  const engine = runtime();
  try {
    const info = await engine.load(
      bundle(
        `{ apiVersion: 1, effects: [{ id: "gain", name: "Gain", apply({ input }) { return input; } }], activate(api) { api.own({ dispose() { globalThis.__moduleFailed++; } }); throw new Error("failed activation"); } }`,
      ),
    );
    assert.equal(info.status, "error");
    assert.equal(engine.registry.effect({ moduleId: "example", exportId: "gain" }), undefined);
    assert.equal(globalThis.__moduleFailed, 1);
    assert.equal((await engine.load(bundle(`{ activate(api) { api.log("legacy renderer"); } }`))).status, "active");
    await engine.clear();
  } finally {
    delete globalThis.__moduleFailed;
  }
});

test("module references and numeric parameters survive project round trips while definitions stay in the worker", async () => {
  const { createInitialEditorState } = await loader.import("/core/interface/editor-state.ts");
  const { createProjectDocument, decodeProjectDocument } = await loader.import("/core/project/project-document.ts");
  const state = createInitialEditorState();
  const clip = {
    id: "clip",
    name: "Panel",
    kind: "object",
    start: 0,
    duration: 1,
    offset: 0,
    y: 0,
    geometry: {
      id: "geometry",
      kind: "module",
      module: { moduleId: "example", exportId: "panel" },
      params: { width: 3 },
    },
    effects: [
      {
        id: "effect",
        kind: "module",
        name: "Gain",
        enabled: true,
        module: { moduleId: "example", exportId: "gain" },
        params: { amount: 50 },
      },
    ],
  };
  const document = createProjectDocument({ ...state, name: "Modules", clips: [clip] });
  const restored = decodeProjectDocument(document);
  assert.deepEqual(restored.clips[0].geometry, clip.geometry);
  assert.deepEqual(restored.clips[0].effects, clip.effects);
  for (const mutate of [
    (clip) => {
      clip.geometry.module.exportId = "";
    },
    (clip) => {
      delete clip.effects[0].module.moduleId;
    },
    (clip) => {
      clip.effects[0].params.amount = "50";
    },
    (clip) => {
      clip.geometry.params.width = Infinity;
    },
  ]) {
    const invalid = structuredClone(document);
    mutate(invalid.clips[0]);
    assert.throws(() => decodeProjectDocument(invalid));
  }
});

test("modules own typed property defaults, validation, bindings and metadata transfer", async () => {
  const {
    validateModuleProperties,
    modulePropertyValues,
    contributionProperties,
    updateModuleProperty,
    applyModulePropertyDefaults,
  } = await loader.import("/core/modules/module-properties.ts");
  const properties = {
    width: { type: "number", label: "Width", default: 2, min: 1, max: 10 },
    caption: { type: "string", label: "Caption", default: "Hello" },
    enabled: { type: "boolean", label: "Enabled", default: true },
    mode: {
      type: "select",
      label: "Mode",
      default: "solid",
      options: [
        { value: "solid", label: "Solid" },
        { value: "wire", label: "Wire" },
      ],
    },
    color: { type: "color", label: "Color", default: 0x336699 },
    data: { type: "json", label: "Data", default: { points: [1, 2] } },
  };
  validateModuleProperties(properties);
  const definition = { id: "panel", name: "Panel", properties };
  const values = modulePropertyValues(definition);
  assert.deepEqual(values, {
    width: 2,
    caption: "Hello",
    enabled: true,
    mode: "solid",
    color: 0x336699,
    data: { points: [1, 2] },
  });
  values.data.points.push(3);
  assert.deepEqual(properties.data.default, { points: [1, 2] });
  const schema = contributionProperties(definition, "object");
  const initial = { kind: "object", geometry: { kind: "module", values: {} } };
  const normalized = applyModulePropertyDefaults(initial, schema);
  const changed = updateModuleProperty(normalized, schema.caption, "Edited");
  assert.equal(changed.geometry.values.caption, "Edited");
  assert.equal(normalized.geometry.values.caption, "Hello");
  assert.deepEqual(initial.geometry.values, {});
  for (const invalid of [
    { width: 0 },
    { width: Infinity },
    { caption: 1 },
    { mode: "missing" },
    { enabled: 1 },
    { color: -1 },
    { typo: 1 },
  ])
    assert.throws(() => modulePropertyValues(definition, invalid));
  for (const property of [
    { type: "number", label: "Bad", default: 0, min: 1 },
    { type: "number", label: "Bad", default: 1, path: ["id"] },
    { type: "number", label: "Bad", default: 1, path: ["geometry", "__proto__", "x"] },
    { type: "number", label: "Bad", default: 1, control: "slider" },
    { type: "select", label: "Bad", default: "missing", options: [{ value: "solid", label: "Solid" }] },
    { type: "json", label: "Bad", default: { nested: NaN } },
    { type: "boolean", label: "Bad", default: 2 },
  ])
    assert.throws(() => validateModuleProperties({ bad: property }));
  const code = `{ apiVersion: 1, objects: [{ id: "panel", name: "Panel", properties: ${JSON.stringify(properties)}, createGeometry(spec, resolve, {three}) { globalThis.__typedModuleValues = spec.values; return new three.BoxGeometry(spec.values.width, 1, 1); } }] }`;
  const engine = runtime();
  const core = new ThreeSceneCore(new THREE.Scene(), undefined, engine.registry);
  try {
    const info = await engine.load(bundle(code));
    assert.equal(info.status, "active");
    assert.deepEqual(structuredClone(info.objects[0].properties), properties);
    const root = await core.upsert({
      id: "typed",
      geometry: {
        id: "geometry",
        kind: "module",
        module: { moduleId: "example", exportId: "panel" },
        values: { caption: "From editor", mode: "wire", width: 4 },
      },
    });
    assert.equal(root.geometry.parameters.width, 4);
    assert.equal(globalThis.__typedModuleValues.caption, "From editor");
    assert.equal(globalThis.__typedModuleValues.enabled, true);
    assert.equal(globalThis.__typedModuleValues.mode, "wire");
  } finally {
    core.dispose();
    await engine.clear();
    delete globalThis.__typedModuleValues;
  }
});

test("every built-in owns its geometry and effect controls, including RGB and numeric switches", async () => {
  const { validateModuleProperties, applyModulePropertyDefaults, updateModuleProperty } = await loader.import(
    "/core/modules/module-properties.ts",
  );
  const { BUILT_IN_OBJECT_PROPERTIES } = await loader.import("/core/modules/built-in-objects/index.ts");
  const { BUILT_IN_EFFECT_PROPERTIES } = await loader.import("/core/modules/built-in-effects/index.ts");
  for (const definition of [...Object.values(BUILT_IN_OBJECT_PROPERTIES), ...Object.values(BUILT_IN_EFFECT_PROPERTIES)])
    validateModuleProperties(definition.properties);
  const box = applyModulePropertyDefaults(
    { kind: "object", geometry: { kind: "box" } },
    BUILT_IN_OBJECT_PROPERTIES.box.properties,
  );
  assert.deepEqual(box.geometry.args, [2, 2, 0.5, 1, 1, 1]);
  assert.equal(box.material.kind, "standard");
  const shape = applyModulePropertyDefaults(
    { kind: "object", geometry: { kind: "shape" } },
    BUILT_IN_OBJECT_PROPERTIES.shape.properties,
  );
  assert.equal(shape.material.kind, "basic");
  assert.equal(shape.castShadow, false);
  for (const definition of Object.values(BUILT_IN_EFFECT_PROPERTIES)) {
    const bound = Object.values(definition.properties).flatMap(
      (property) => property.channels ?? (property.path ? [property.path] : []),
    );
    for (const key of Object.keys(definition.defaults))
      assert.ok(
        bound.some((path) => path[0] === "params" && path[1] === key),
        `${definition.id}.${key} has no module-owned control`,
      );
  }
  const tint = updateModuleProperty(
    { params: { red: 100, green: 100, blue: 100 } },
    BUILT_IN_EFFECT_PROPERTIES.tint.properties.color,
    0xff0000,
  );
  assert.deepEqual(tint.params, { red: 100, green: 0, blue: 0 });
  const invert = updateModuleProperty({ params: { alpha: 0 } }, BUILT_IN_EFFECT_PROPERTIES.invert.properties.alpha, 1);
  assert.equal(invert.params.alpha, 1);
});

test("effect modules derive numeric and RGB bindings from their own property declarations", async () => {
  const engine = runtime();
  globalThis.__propertyEffect = undefined;
  try {
    const info = await engine.load(
      bundle(`{ apiVersion: 1, effects: [{ id: "bound", name: "Bound", properties: {
      amount: { type: "number", label: "Amount", default: 50, path: ["params", "amount"] },
      color: { type: "color", label: "Color", default: 16711680, channels: [["params", "red"], ["params", "green"], ["params", "blue"]] },
      caption: { type: "string", label: "Caption", default: "Effect" }
    }, apply({input, params, values}) { globalThis.__propertyEffect = {params, values}; return input; } }] }`),
    );
    assert.equal(info.status, "active");
    const input = vec4(1);
    const effect = {
      id: "bound",
      name: "Bound",
      enabled: true,
      kind: "module",
      module: { moduleId: "example", exportId: "bound" },
      params: {},
    };
    const output = applyClipEffectNodes({
      modules: engine.registry,
      input,
      sample: () => input,
      filterMasks: createFilterRegionNodeCache(),
      effects: [effect],
    });
    assert.equal(output, input);
    assert.deepEqual(globalThis.__propertyEffect, {
      params: { amount: 50, red: 100, green: 0, blue: 0 },
      values: { caption: "Effect" },
    });
  } finally {
    await engine.clear();
    delete globalThis.__propertyEffect;
  }
});
