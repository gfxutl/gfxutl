import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import typescript from "prettier/plugins/typescript";

const root = resolve(new URL("..", import.meta.url).pathname);
async function sources(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) => {
        if (["node_modules", "dist", "tests", "scripts", "public"].includes(entry.name)) return [];
        const path = join(directory, entry.name);
        return entry.isDirectory() ? sources(path) : /\.tsx?$/.test(path) && !path.endsWith(".d.ts") ? [path] : [];
      }),
    )
  ).flat();
}
const files = new Set(await sources(root));
const graph = new Map();
const errors = [];
const label = (path) => relative(root, path).replaceAll("\\", "/");
for (const file of files) {
  const ast = await typescript.parsers.typescript.parse(await readFile(file, "utf8"));
  const edges = [];
  function edge(specifier, typeOnly) {
    if (!specifier?.startsWith(".")) return;
    const base = resolve(dirname(file), specifier);
    const target = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((path) => files.has(path));
    if (!target) return;
    edges.push({ target, typeOnly });
    const from = label(file),
      to = label(target);
    if (
      from.startsWith("core/domain/") &&
      /^core\/(interface|engine|protocol|project|persistence|runtime|i18n)/.test(to)
    )
      errors.push(`${from} imports an application/transport implementation: ${to}`);
    if (from.startsWith("core/engine/") && /^core\/(interface|runtime|project|persistence|i18n)/.test(to))
      errors.push(`${from} imports a main-thread implementation: ${to}`);
    if (from.startsWith("components/") && to.startsWith("core/engine/"))
      errors.push(`${from} imports a Worker implementation: ${to}`);
  }
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration"].includes(node.type) && node.source)
      edge(
        node.source.value,
        (node.importKind || node.exportKind) === "type" ||
          (node.specifiers?.length > 0 &&
            node.specifiers.every((item) => item.importKind === "type" || item.exportKind === "type")),
      );
    if (node.type === "ImportExpression") edge(node.source?.value, false);
    if (node.type === "TSImportType") edge(node.argument?.value, true);
    if (node.type === "NewExpression" && node.callee?.name === "URL") edge(node.arguments[0]?.value, false);
    for (const [key, value] of Object.entries(node)) {
      if (["loc", "range", "tokens", "comments"].includes(key)) continue;
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object") visit(value);
    }
  }
  visit(ast);
  graph.set(file, edges);
}
const complete = new Set(),
  active = new Set();
function checkCycles(file, chain = []) {
  if (active.has(file)) {
    errors.push(`Runtime import cycle: ${[...chain, file].map(label).join(" -> ")}`);
    return;
  }
  if (complete.has(file)) return;
  active.add(file);
  for (const edge of graph.get(file) || []) if (!edge.typeOnly) checkCycles(edge.target, [...chain, file]);
  active.delete(file);
  complete.add(file);
}
for (const file of files) checkCycles(file);
const reached = new Set();
function reach(file) {
  if (reached.has(file)) return;
  reached.add(file);
  for (const edge of graph.get(file) || []) reach(edge.target);
}
for (const entry of ["main.tsx", "vite.config.ts", "functions/_middleware.ts"]) reach(resolve(root, entry));
for (const file of files) if (!reached.has(file)) errors.push(`Unconnected production module: ${label(file)}`);
assert.equal(errors.length, 0, errors.join("\n"));
console.log(
  `Architecture checks passed for ${files.size} modules: dependency boundaries, runtime cycles, entrypoint reachability.`,
);
