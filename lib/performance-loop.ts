import type { PageAnchor } from "./practice-segments";

export type PaperBounds = { pageId: string; top: number; height: number };
export type LoopRange = { start: number; end: number };

// Page labels and gaps are outside the paper. Keep a little context above A
// and B, even if the marker is at the very top of the first page.
export const readingLine = 20;

export function paperFraction(clientY: number, paper: Pick<DOMRect, "top" | "height">) {
  return Math.max(0, Math.min(1, (clientY - paper.top) / paper.height));
}

export function markerTop(papers: PaperBounds[], anchor: PageAnchor) {
  const paper = papers.find((entry) => entry.pageId === anchor.pageId);
  if (!paper || paper.height <= 0) return;
  return Math.max(0, paper.top + paper.height * anchor.fraction - readingLine);
}

export function loopRange(papers: PaperBounds[], a: PageAnchor, b: PageAnchor) {
  const start = markerTop(papers, a);
  const end = markerTop(papers, b);
  if (start === undefined || end === undefined || end <= start) return;
  return { start, end };
}

export function advanceScroll(
  position: number,
  elapsedMs: number,
  speed: number,
  scrollLimit: number,
  range?: LoopRange,
) {
  const step = (Math.max(0, Math.min(80, elapsedMs)) * speed) / 1000;
  const next = position + step;
  if (range && range.end > range.start) {
    if (next < range.start || next >= range.end) {
      const overrun = Math.max(0, next - range.end);
      return {
        top: range.start + overrun % (range.end - range.start),
        wrapped: true,
        done: false,
      };
    }
    return { top: next, wrapped: false, done: false };
  }
  return { top: Math.min(next, scrollLimit), wrapped: false, done: next >= scrollLimit };
}
