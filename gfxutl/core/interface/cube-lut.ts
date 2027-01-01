export interface ColorLutSpec {
  name: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  data: number[];
  intensity: number;
}

export function parseCubeLut(text: string, fallbackName = "Imported LUT"): ColorLutSpec {
  let name = fallbackName;
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const data: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [keyword, ...rest] = line.match(/"[^"]*"|\S+/g) ?? [];
    if (keyword === "TITLE") name = rest.join(" ").replace(/^"|"$/g, "") || name;
    else if (keyword === "LUT_3D_SIZE") size = Number(rest[0]);
    else if (keyword === "DOMAIN_MIN") domainMin = tuple(rest, "DOMAIN_MIN");
    else if (keyword === "DOMAIN_MAX") domainMax = tuple(rest, "DOMAIN_MAX");
    else if (/^[+-]?(?:\d|\.\d)/.test(keyword ?? "")) {
      const values = [keyword, ...rest].slice(0, 3).map(Number);
      if (values.length !== 3 || values.some((value) => !Number.isFinite(value)))
        throw new Error("LUTのRGB値が不正です");
      data.push(...values);
    }
  }
  if (!Number.isInteger(size) || size < 2 || size > 64) throw new Error("2〜64のLUT_3D_SIZEが必要です");
  if (data.length !== size ** 3 * 3) throw new Error(`LUTデータ数が不正です（${size ** 3}行必要）`);
  return { name, size, domainMin, domainMax, data, intensity: 100 };
}

function tuple(values: string[], label: string): [number, number, number] {
  const numbers = values.slice(0, 3).map(Number);
  if (numbers.length !== 3 || numbers.some((value) => !Number.isFinite(value))) throw new Error(`${label}が不正です`);
  return numbers as [number, number, number];
}
