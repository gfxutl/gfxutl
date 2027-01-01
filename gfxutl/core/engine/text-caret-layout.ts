import type { TextAlignment } from "../protocol/engine-protocol";

export interface TextCaretPosition {
  offset: number;
  x: number;
  y: number;
}

export function textCaretOffsetAtPoint(positions: TextCaretPosition[], x: number, y: number) {
  let closest: TextCaretPosition | undefined;
  let rowDistance = Infinity;
  let columnDistance = Infinity;
  for (const position of positions) {
    const row = Math.abs(position.y - y);
    const column = Math.abs(position.x - x);
    if (row < rowDistance - 0.000001 || (Math.abs(row - rowDistance) < 0.000001 && column < columnDistance)) {
      closest = position;
      rowDistance = row;
      columnDistance = column;
    }
  }
  return closest?.offset;
}

/** Shared line origins keep Canvas drawing and insertion carets aligned. */
export function textLineLayout(
  text: string,
  measure: (text: string) => number,
  spacing: number,
  alignment: TextAlignment = "center",
) {
  const lines = text
    .split("\n")
    .map((line) => ({ text: line, width: Math.max(0, measure(line) + Math.max(0, [...line].length - 1) * spacing) }));
  const width = Math.max(0, ...lines.map((line) => line.width));
  return lines.map((line) => ({
    ...line,
    left: alignment === "left" ? -width / 2 : alignment === "right" ? width / 2 - line.width : -line.width / 2,
  }));
}

/** Canvas font measurements expressed in the text plane's local coordinates. */
export function textCaretLayout(
  text: string,
  size: number,
  lineHeight: number,
  measure: (text: string) => number,
  spacing: number,
  alignment: TextAlignment = "center",
): TextCaretPosition[] {
  const lines = textLineLayout(text, measure, spacing, alignment);
  const positions: TextCaretPosition[] = [];
  let lineStart = 0;
  lines.forEach((line, row) => {
    const characters = [...line.text];
    const y = ((lines.length - 1) / 2 - row) * lineHeight * size;
    positions.push({ offset: lineStart, x: line.left, y });
    let prefix = "";
    characters.forEach((character, index) => {
      prefix += character;
      const gapCount = Math.min(index + 1, characters.length - 1);
      positions.push({ offset: lineStart + prefix.length, x: measure(prefix) + gapCount * spacing + line.left, y });
    });
    lineStart += line.text.length + 1;
  });
  return positions;
}
