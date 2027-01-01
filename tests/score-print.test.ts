import test from "node:test";
import assert from "node:assert/strict";
import { sampleArrangement } from "../lib/arrangement";
import {
  paginateScore,
  printArrangement,
  PRINT_MUSIC_HEIGHT,
  PRINT_MUSIC_WIDTH,
} from "../lib/score-print";

test("print keeps every system and caption on one page in source order", () => {
  const systems = Array.from({ length: 128 }, (_, i) => ({
    i,
    width: i % 5 ? 1480 : 1900,
    height: 330 + i * 8,
  }));
  const pages = paginateScore(systems, 1480);
  assert.ok(pages.length > 1);
  assert.deepEqual(pages.flat().map(row => row.system), systems);
  for (const page of pages) {
    assert.ok(page.length > 0);
    assert.ok(page.reduce((sum, row) => sum + row.height, 0) <= PRINT_MUSIC_HEIGHT);
  }
});

test("short last systems keep the same scale and dense bars fit inside both margins", () => {
  const [full, short, wide, tall] = paginateScore([
    { width: 1480, height: 360 },
    { width: 740, height: 360 },
    { width: 3350, height: 360 },
    { width: 1480, height: 4000 },
  ], 1480).flat();
  assert.equal(full.height, short.height);
  assert.equal(full.width, short.width * 2);
  assert.ok(wide.width <= PRINT_MUSIC_WIDTH && wide.shrink);
  assert.equal(tall.height, PRINT_MUSIC_HEIGHT);
  assert.ok(tall.width < PRINT_MUSIC_WIDTH && tall.shrink);
});

test("print starts a new page only after the music area is exhausted", () => {
  const row = { width: PRINT_MUSIC_WIDTH, height: PRINT_MUSIC_HEIGHT / 2 - 32 };
  assert.deepEqual(paginateScore([], PRINT_MUSIC_WIDTH), []);
  assert.deepEqual(paginateScore([row, row], PRINT_MUSIC_WIDTH).map(p => p.length), [2]);
  assert.deepEqual(paginateScore([row, row, row], PRINT_MUSIC_WIDTH).map(p => p.length), [2, 1]);
});

test("hiding lyrics for print preserves vocal references, repeats and the saved arrangement", () => {
  const score = sampleArrangement(1, "page-1");
  score.lyricLineCount = 6;
  const bar = score.sections[0].bars[0];
  bar.vocalNotes = [{ id: "one", tick: 0, degree: 1, octave: 0, durationTicks: 48 }];
  bar.lyrics = [{ tick: 0, verse: 3, text: "风", vocalNoteId: "one" }];
  const original = structuredClone(score);
  const hidden = printArrangement(score, false);
  assert.deepEqual(hidden.sections[0].bars[0].lyrics, []);
  assert.deepEqual(hidden.sections[0].bars[0].vocalNotes, bar.vocalNotes);
  assert.deepEqual(hidden.sections[0].repeat, score.sections[0].repeat);
  assert.deepEqual(printArrangement(score, true).sections, score.sections);
  assert.deepEqual(original, score);
});
