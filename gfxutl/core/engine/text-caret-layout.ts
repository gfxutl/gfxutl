export interface TextCaretPosition { offset: number; x: number; y: number }

export function textCaretOffsetAtPoint(positions: TextCaretPosition[], x: number, y: number) {
  let closest: TextCaretPosition | undefined;
  let rowDistance = Infinity;
  let columnDistance = Infinity;
  for (const position of positions) {
    const row = Math.abs(position.y - y);
    const column = Math.abs(position.x - x);
    if (row < rowDistance - 0.000001 || Math.abs(row - rowDistance) < 0.000001 && column < columnDistance) {
      closest = position;
      rowDistance = row;
      columnDistance = column;
    }
  }
  return closest?.offset;
}

/** Canvas font measurements expressed in the text plane's local coordinates. */
export function textCaretLayout(text: string, size: number, lineHeight: number, measure: (text: string) => number, spacing: number): TextCaretPosition[] {
  const lines = text.split("\n");
  const positions: TextCaretPosition[] = [];
  let lineStart = 0;
  lines.forEach((line, row) => {
    const characters = [...line];
    const width = measure(line) + Math.max(0, characters.length - 1) * spacing;
    const y = ((lines.length - 1) / 2 - row) * lineHeight * size;
    positions.push({ offset: lineStart, x: -width / 2, y });
    let prefix = "";
    characters.forEach((character, index) => {
      prefix += character;
      const gapCount = Math.min(index + 1, characters.length - 1);
      positions.push({ offset: lineStart + prefix.length, x: measure(prefix) + gapCount * spacing - width / 2, y });
    });
    lineStart += line.length + 1;
  });
  return positions;
}
