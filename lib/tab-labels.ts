import type { TabGeometry } from "./recognition";

// Sparse text OCR can miss an isolated "G" or "C". Look for compact words in
// the strip above the strings. Exclude the outer edges, section titles and
// marks touching the high E string. Coordinates are in the full crop's pixels.
export function headerWords({ gray, gap, lines, width, boundaries }: TabGeometry) {
  const top = Math.max(0, Math.floor(lines[0] - 2.45 * gap));
  const bottom = Math.floor(lines[0] - 0.4 * gap);
  const boxes: { x: number; y: number; w: number; h: number }[] = [];
  if (bottom - top < 6) return boxes;
  const left = Math.max(0, Math.floor(boundaries[0]));
  const right = Math.min(width, Math.ceil(boundaries.at(-1)!));
  let start = -1, last = -1, min = bottom, max = top;
  function flush() {
    const w = last - start + 1, h = max - min + 1;
    if (start >= 0 && w >= gap * 0.34 && w <= 6 * gap &&
        h >= 0.55 * gap && h <= 1.9 * gap && min > top && max < bottom - 1)
      boxes.push({ x: start, y: min, w, h });
    start = -1;
    min = bottom;
    max = top;
  }
  for (let x = left; x < right; x++) {
    if (start >= 0 && x - last > 0.55 * gap) flush();
    for (let y = top; y < bottom; y++) {
      if (gray[y * width + x] > 144) continue;
      if (start < 0) start = x;
      min = Math.min(min, y);
      max = Math.max(max, y);
      last = x;
    }
  }
  flush();
  return boxes;
}
