import { readFile } from "node:fs/promises";

export async function readStyles(url = new URL("../../styles.css", import.meta.url)) {
  let source = await readFile(url, "utf8");
  const imports = [...source.matchAll(/@import\s+"(\.[^"]+)";/g)];
  for (const match of imports) source = source.replace(match[0], await readStyles(new URL(match[1], url)));
  return source;
}
