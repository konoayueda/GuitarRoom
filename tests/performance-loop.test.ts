import assert from "node:assert/strict";
import { test } from "node:test";
import { DEMOS } from "../lib/models";
import {
  advanceScroll, loopRange, markerTop, paperFraction, readingLine,
} from "../lib/performance-loop";
import { segmentProblem, type PracticeSpan } from "../lib/practice-segments";

const a = { pageId: "photo", fraction: 0.25, rotation: 0 };
const b = { pageId: "pdf", fraction: 1, rotation: 90 };
const pages = [
  { pageId: "photo", top: 32, height: 640 },
  { pageId: "pdf", top: 704, height: 320 },
];

test("selecting on a partially scrolled paper ignores the unscaled page label", () => {
  assert.equal(paperFraction(40, { top: -120, height: 640 }), a.fraction);
  assert.equal(paperFraction(1, { top: 5, height: 100 }), 0);
  assert.equal(paperFraction(500, { top: 5, height: 100 }), 1);
  assert.equal(markerTop(pages, a), 32 + 160 - readingLine);
  assert.equal(markerTop([{ ...pages[0], height: 1280 }], a), 32 + 320 - readingLine);
  assert.equal(markerTop([], a), undefined);
});

test("same-page and mixed-page markers follow their own sheet dimensions", () => {
  const samePage = { ...a, fraction: 0.75 };
  assert.deepEqual(loopRange(pages, a, samePage), { start: 172, end: 492 });
  assert.deepEqual(loopRange(pages, a, b), { start: 172, end: 1004 });
  assert.equal(loopRange(pages, a, a), undefined);
  assert.equal(loopRange(pages, b, a), undefined);
  assert.equal(loopRange(pages.slice(0, 1), a, b), undefined);
});

test("a marker at the bottom of the last page wraps before the ordinary end check", () => {
  const range = loopRange(pages, a, b)!;
  assert.deepEqual(advanceScroll(1003, 40, 50, 1004, range),
    { top: 173, wrapped: true, done: false });
  assert.deepEqual(advanceScroll(1003, 40, 50, 1004),
    { top: 1004, wrapped: false, done: true });
  assert.equal(advanceScroll(100, 20_000, 50, 1004).top, 104);
});

test("the loop keeps subpixel motion and timing across multiple passes", () => {
  for (const fps of [60, 120]) {
    let y = 12;
    let wraps = 0;
    for (let i = 0; i < fps * 11; i++) {
      const frame = advanceScroll(y, 1000 / fps, 2, 250, { start: 12, end: 16 });
      y = frame.top;
      if (frame.wrapped) wraps++;
    }
    assert.equal(wraps, 5);
    assert.ok(Math.abs(y - 14) < 1e-8);
  }
});

test("a saved range rejects missing, reversed and rotated endpoint pages", () => {
  const score = {
    ...DEMOS[0],
    pages: [a, b].map((point) => ({
      ...DEMOS[0].pages[0], id: point.pageId, rotation: point.rotation,
    })),
  };
  const span: PracticeSpan = { mode: "score", a, b, delay: "3", speed: 18, zoom: "75", loop: true };
  assert.equal(segmentProblem(score, span), undefined);
  assert.ok(segmentProblem(score, { ...span, b: a }));
  assert.ok(segmentProblem(score, { ...span, a: { ...a, rotation: 90 } }));
  assert.ok(segmentProblem({ ...score, pages: [...score.pages].reverse() }, span));
  assert.ok(segmentProblem({ ...score, pages: score.pages.slice(0, 1) }, span));
});
