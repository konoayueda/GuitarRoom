import type { RecognitionRect } from "./recognition";

type Rule = {
  y: number;
  thickness: number;
  left: number;
  right: number;
  ink: number;
  longestHole: number;
};

// Composite over white, including transparent margins in PNGs. Sample the
// paper tone rather than assuming that a scanned page is pure white.
function darkness(data: ImageData["data"], i: number) {
  return (1020 - data[i] - 2 * data[i + 1] - data[i + 2]) * data[i + 3] / 1020;
}

function horizontalRules({ data, width, height }: ImageData) {
  const histogram = new Uint32Array(256);
  const step = Math.max(1, Math.floor(Math.sqrt(width * height / 16000)));
  let samples = 0;
  for (let y = 0; y < height; y += step)
    for (let x = 0; x < width; x += step) {
      histogram[Math.round(darkness(data, 4 * (y * width + x)))]++;
      samples++;
    }
  let paper = 0, remaining = samples * 0.15;
  while (paper < 255 && (remaining -= histogram[paper]) > 0) paper++;
  const threshold = paper + 25;
  const rules: Rule[] = [];
  let peak: Rule | undefined;
  for (let y = 0; y < height; y++) {
    // Ignore specks and isolated vertical strokes. Digits often interrupt a
    // string, so measure total support across several runs, not just one.
    let left = width, right = 0, ink = 0, longestHole = 0;
    let start = 0;
    for (let x = 0; x <= width; x++) {
      if (x < width && darkness(data, 4 * (y * width + x)) > threshold) continue;
      if (x - start >= 5) {
        if (ink) longestHole = Math.max(longestHole, start - right);
        left = Math.min(left, start);
        right = x;
        ink += x - start;
      }
      start = x + 1;
    }
    if (ink < width * 0.15) {
      if (peak) rules.push(peak);
      peak = undefined;
    } else if (!peak) {
      peak = { y, thickness: 1, left, right, ink, longestHole };
    } else {
      // Merge adjacent scanlines from thick or antialiased rules.
      peak.y += 0.5;
      peak.thickness++;
      if (ink > peak.ink) Object.assign(peak, { ink, left, right, longestHole });
    }
  }
  if (peak) rules.push(peak);
  return rules;
}

/** Locate individual printed tablature systems on a horizontal page.
 * Returned bounds are relative to the input, suitable for recapturing each
 * row at higher resolution. Note and bar validation happens on that crop.
 */
export function detectTabLines(image: ImageData): RecognitionRect[] {
  const { width, height } = image;
  if (width < 30 || height < 16 || image.data.length !== 4 * width * height) return [];
  const rules = horizontalRules(image);
  const rows: { left: number; right: number; first: number; last: number; gap: number }[] = [];
  for (let i = 0; i + 5 < rules.length; i++) {
    const strings = rules.slice(i, i + 6);
    const first = strings[0].y, last = strings[5].y;
    const gap = (last - first) / 5;
    // A whole-page preview can be smaller than the final OCR capture.
    const tolerance = Math.max(1, gap * 0.22);
    if (gap < 3 || strings.some((r, j) =>
      r.thickness > gap * 0.46 ||
      Math.abs(r.y - (first + gap * j)) > tolerance ||
      (j && Math.abs(r.y - strings[j - 1].y - gap) > tolerance))) continue;

    const left = Math.min(...strings.map(r => r.left));
    const right = Math.max(...strings.map(r => r.right));
    const span = right - left;
    // A chord diagram is too narrow for a system. A row of diagrams has
    // repeated large holes rather than strings spanning the same columns.
    if (span < Math.max(10 * gap, width * 0.24) ||
        strings.some(r => r.ink < span * 0.55 || r.right - r.left < span * 0.8) ||
        strings.filter(r => r.longestHole > 2.5 * gap).length >= 4)
      continue;
    // Never select a movable six-line window out of a ruled grid.
    const continues = (r: Rule | undefined, y: number) => r &&
      Math.abs(r.y - y) <= tolerance && r.ink >= span * 0.55 &&
      Math.min(r.right, right) - Math.max(r.left, left) >= span * 0.8;
    if (continues(rules[i - 1], first - gap) || continues(rules[i + 6], last + gap))
      continue;
    rows.push({ left, right, first, last, gap });
    i += 5;
  }

  // Reserve three string gaps for chords and two for stems. Where systems
  // are close, divide the whitespace at one shared boundary.
  return rows.map(({ left, right, first, last, gap }, i) => {
    const prev = rows[i - 1], next = rows[i + 1];
    const ceiling = prev ? Math.round((3 * prev.last + 2 * first) / 5) : 0;
    const floor = next ? Math.round((3 * last + 2 * next.first) / 5) : height;
    const x = Math.max(0, Math.floor(left - gap)) / width;
    const y = Math.max(ceiling, Math.floor(first - 3 * gap)) / height;
    return {
      x, y,
      w: Math.min(width, Math.ceil(right + gap)) / width - x,
      h: Math.min(floor, Math.ceil(last + 2 * gap)) / height - y,
    };
  });
}
