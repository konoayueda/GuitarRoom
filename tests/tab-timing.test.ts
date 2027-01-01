import assert from "node:assert/strict";
import { test } from "node:test";
import { type RecognizedBar, type RecognizedNote } from "../lib/recognition";
import { recognizeTab } from "../lib/tab-recognizer";
import { inferTabTiming, resizeBarGrid, retimeBar } from "../lib/tab-timing";

function fromPositions(positions: number[]): RecognizedBar {
  const x = 0.17, w = 0.35;
  const notes = positions.map((position, i): RecognizedNote => ({
    id: "n" + i, x: x + position * w - 0.004, w: 0.008, y: 0.5, h: 0.12,
    fret: 3, tick: null, stringIndex: i % 6, confidence: 92, reviewed: true,
  }));
  return { id: "a", x, w, notes, chordName: "C", notesConfirmed: false, rhythmConfirmed: false };
}
const ticks = (bar: RecognizedBar) => bar.notes.map(n => n.tick);

test("按原图间距保留小节内和开头的空拍，重排可显式改为均分", () => {
  const source = fromPositions([0.0625, 0.1875, 0.4375, 0.8125]);
  const spaced = inferTabTiming(source, "4/4");
  assert.equal(spaced.grid, 8);
  assert.equal(spaced.timing, "spacing");
  assert.deepEqual(ticks(spaced), [0, 1, 3, 6]);
  assert.deepEqual(ticks(source), [null, null, null, null]);
  const even = retimeBar(spaced, "4/4", 8, "even");
  assert.equal(even.timing, "even");
  assert.deepEqual(ticks(even), [0, 2, 4, 6]);
  assert.deepEqual(ticks(retimeBar(even, "4/4", 8, "spacing")), ticks(spaced));
  assert.deepEqual(ticks(inferTabTiming(fromPositions([0.3125, 0.5625, 0.8125]), "4/4")), [2, 4, 6]);
});

test("同拨按音符中心分组，双位品号宽度和输入顺序不改变拍点，保留待核对的品位", () => {
  const input = fromPositions([0.56, 0.06, 0.57, 0.81, 0.06]);
  const wide = input.notes[2];
  wide.x -= 0.006;
  wide.w += 0.012;
  wide.fret = 12;
  const unclear = input.notes[4];
  unclear.fret = null;
  unclear.confidence = 30;
  unclear.reviewed = false;
  const bar = inferTabTiming(input, "4/4");
  assert.deepEqual(ticks(bar), [4, 0, 4, 6, 0]);
  assert.equal(bar.notes[2].fret, 12);
  assert.deepEqual(bar.notes[4], { ...unclear, tick: 0 });
  assert.deepEqual(ticks(retimeBar(bar, "4/4", 16, "spacing")), [8, 0, 8, 12, 0]);
});

test("均匀的八分音允许印刷边距，遇到半格和密集音符可推到十六分", () => {
  const inset = fromPositions(Array.from({ length: 8 }, (_, i) => (i + 1) / 9));
  assert.equal(inferTabTiming(inset, "4/4").grid, 8);
  assert.deepEqual(ticks(inferTabTiming(inset, "4/4")), [0, 1, 2, 3, 4, 5, 6, 7]);
  const sparse = inferTabTiming(fromPositions([0.0625, 0.25, 0.4375, 0.5625, 0.8125]), "4/4");
  assert.equal(sparse.grid, 16);
  assert.deepEqual(ticks(sparse), [0, 3, 6, 8, 12]);
  const pickup = inferTabTiming(fromPositions([1.5, 2.5, 5.5, 8.5].map(x => x / 16)), "4/4");
  assert.deepEqual(ticks(pickup), [1, 2, 5, 8]);
  for (const meter of ["4/4", "3/4", "6/8"] as const) {
    const count = meter === "4/4" ? 16 : 12;
    const source = fromPositions(Array.from({ length: count }, (_, i) => (i + 0.5) / count));
    const result = inferTabTiming(source, meter);
    assert.equal(result.grid, 16);
    assert.deepEqual(ticks(result), source.notes.map((_, i) => i));
  }
});

test("3/4 和 6/8 使用六个八分格，变换拍号不会把溢出音符塞入末格", () => {
  for (const meter of ["3/4", "6/8"] as const) {
    const result = inferTabTiming(fromPositions([0.08, 0.25, 0.58, 0.92]), meter);
    assert.equal(result.grid, 8);
    assert.deepEqual(ticks(result), [0, 1, 3, 5]);
    const longer = inferTabTiming(fromPositions([0.0625, 0.1875, 0.8125]), "4/4");
    longer.chordChanges = [{ id: "g", chordName: "G", tick: 6 }];
    const shorter = resizeBarGrid(longer, meter, 16);
    assert.deepEqual(ticks(shorter), [0, 2, null]);
    assert.equal(shorter.chordChanges?.[0].tick, null);
  }
});

test("过密和无有效原图位置的音符留待安排，不生成同一弦同拍的重复起音", () => {
  const input = fromPositions([0.05, 0.055, 0.30, -0.1, 1.2]);
  input.notes[1].stringIndex = input.notes[0].stringIndex;
  assert.deepEqual(ticks(inferTabTiming(input, "4/4")), [0, null, 2, null, null]);
  const crowded = fromPositions(Array.from({ length: 17 }, (_, i) => (i + 0.5) / 17));
  const result = inferTabTiming(crowded, "4/4");
  const placed = ticks(result).filter(t => t !== null);
  assert.equal(result.grid, 16);
  assert.ok(placed.length < crowded.notes.length);
  assert.equal(new Set(placed).size, placed.length);
  assert.ok(ticks(retimeBar(result, "4/4", 16, "even")).every(t => t === null));
  assert.deepEqual(ticks(inferTabTiming(fromPositions([]), "6/8")), []);
});

test("重排同步换和弦与 ×，保留手补音和独立换和弦的实际时刻，清除确认", () => {
  const bar = inferTabTiming(fromPositions([0.0625, 0.1875, 0.4375, 0.8125]), "4/4");
  bar.notes[2].marker = "cross";
  bar.notes.push({ ...bar.notes[0], id: "manual", manual: true, tick: 5, x: 0.25 });
  bar.chordChanges = [
    { id: "am", chordName: "Am", tick: 3 },
    { id: "g", chordName: "G", tick: 7 },
  ];
  bar.notesConfirmed = bar.rhythmConfirmed = true;
  const before = structuredClone(bar);
  const changed = retimeBar(bar, "4/4", 16, "even");
  assert.deepEqual(ticks(changed), [0, 4, 8, 12, 10]);
  assert.equal(changed.notes[2].marker, "cross");
  assert.deepEqual(changed.chordChanges?.map(change => change.tick), [8, 14]);
  assert.equal(changed.notesConfirmed, false);
  assert.equal(changed.rhythmConfirmed, false);
  assert.deepEqual(bar, before);
  const manual = bar.notes.at(-1)!;
  manual.tick = 4;
  manual.stringIndex = bar.notes[2].stringIndex;
  const conflict = retimeBar(bar, "4/4", 8, "even");
  assert.deepEqual(ticks(conflict), [0, 2, null, 6, 4]);
  assert.equal(conflict.chordChanges?.[0].tick, null);
});

test("仅改网格精确换算已校对的拍点，不猜测半格音和含糊的换和弦位置", () => {
  const bar = fromPositions([0.09, 0.37, 0.8]);
  bar.grid = 16;
  bar.notes.forEach((note, i) => { note.tick = [0, 5, 12][i]; });
  bar.chordChanges = [{ id: "d", chordName: "D", tick: 5 }];
  const smaller = resizeBarGrid(bar, "4/4", 8);
  assert.deepEqual(ticks(smaller), [0, null, 6]);
  assert.equal(smaller.chordChanges?.[0].tick, null);
  bar.notes[2].tick = 5;
  assert.equal(retimeBar(bar, "4/4", 16, "spacing").chordChanges?.[0].tick, null);
});

test("取消识别后不继续取像素，不可用的画布明确提示重新框选", async () => {
  const controller = new AbortController();
  const empty = { getContext: () => null } as unknown as HTMLCanvasElement;
  await assert.rejects(recognizeTab(empty, "4/4", controller.signal, () => controller.abort()),
    { name: "AbortError" });
  await assert.rejects(recognizeTab(empty, "4/4", controller.signal, () => assert.fail()),
    { name: "AbortError" });
  await assert.rejects(recognizeTab(empty, "4/4", new AbortController().signal, () => {}),
    /无法读取谱面图像/);
});
