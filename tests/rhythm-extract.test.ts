import assert from "node:assert/strict";
import { test } from "node:test";
import {
  barTicks, buildPlayback, EMPTY_ARRANGEMENT, makeEvent, type Arrangement,
  type ArrangementEvent, type PlaybackPlan,
} from "../lib/arrangement";
import { CHORDS } from "../lib/chords";
import { appendAccompaniment } from "../lib/auto-accompaniment";
import { buildDrillPlayback } from "../lib/drill-playback";
import { buildPickingOrder, picksFor, type PickGroup } from "../lib/picking-order";
import { extractRhythm } from "../lib/rhythm-extract";
import { patternMusic, rhythmPresets } from "../lib/rhythm-pattern";

const [C, Am] = CHORDS;
const music = (meter: Arrangement["meter"], ...bars: ArrangementEvent[][]): Arrangement => ({
  ...EMPTY_ARRANGEMENT, meter, sections: [{
    id: "s", label: "主歌", repeat: 1, bars: bars.map((events, i) => ({ id: "bar-" + i, events })),
  }],
});
const melody = (duration: number, ...ticks: number[]): ArrangementEvent => ({
  ...makeEvent(C, duration),
  notes: ticks.map(offsetTick => ({ offsetTick, stringIndex: 5, fret: 7 })),
});

function extract(a: Arrangement, i = 0, plan: PlaybackPlan = buildPlayback(a)) {
  const bar = plan.bars[i], order = buildPickingOrder(plan, a, 3);
  const result = extractRhythm(order, bar, a.meter);
  if (result.pattern) {
    // Training the pattern on a different chord must reproduce the same
    // right-hand rhythm and string order, without the original TAB frets.
    const converted = patternMusic(result.pattern, Am, 75);
    assert.deepEqual(converted.errors, []);
    const played = buildPickingOrder(buildPlayback(converted.music), converted.music, 0);
    const original = picksFor(order, bar.startTick, bar.endTick);
    const sequence = (groups: PickGroup[], start: number) =>
      groups.map(g => [g.tick - start, g.stroke, g.notes.map(n => n.string)]);
    assert.deepEqual(sequence(played.groups, 0), sequence(original.groups, bar.startTick));
    assert.ok(played.groups.every(g => g.notes.every(n => n.fret === Am.frets[6 - n.string])));
  }
  return result;
}

test("按实际起音提取下扫、上扫、单拨与同拨，保留过弦顺序和原谱小节号", () => {
  const a = music("4/4", [makeEvent(null, 96)], [
    { ...makeEvent(C, 24), stroke: "down" },
    { ...makeEvent(C, 24), stroke: "up",
      notes: [1, 3, 5].map(stringIndex => ({ offsetTick: 0, stringIndex, fret: 0 })) },
    melody(24, 0),
    { ...makeEvent(C, 24),
      notes: [1, 4].map(stringIndex => ({ offsetTick: 0, stringIndex, fret: 0 })) },
  ]);
  a.sections[0].repeat = 2;
  const selected = buildPlayback(a, { from: "bar-1", to: "bar-1" });
  const { pattern } = extract(a, 1, selected);
  assert.deepEqual(pattern, {
    id: "score:bar-1", name: "第 2 小节", meter: "4/4", stepTicks: 24, steps: [
      { action: "down", strings: [5, 4, 3, 2, 1] },
      { action: "up", strings: [1, 3, 5] },
      { action: "pluck", strings: [1] },
      { action: "pluck", strings: [5, 2] },
    ],
  });
});

test("不同拍号取可容纳每个起音的最大网格，原样保留分解节奏", () => {
  for (const meter of ["4/4", "3/4", "6/8"] as const) {
    const duration = barTicks(meter);
    for (const step of meter === "6/8" ? [12, 6, 4] : [24, 12, 8, 6]) {
      const a = music(meter, [melody(duration, 0, step, duration - step)]);
      const { pattern } = extract(a);
      assert.equal(pattern?.stepTicks, step);
      assert.equal(pattern?.steps.length, duration / step);
    }
    const a = music(meter, [makeEvent(C, duration)]);
    a.pattern = "arpeggio";
    assert.equal(extract(a).pattern?.stepTicks, 12);
  }
});

test("保持和空拍依实际本小节延响区分，二者均不新增拨弦", () => {
  const a = music("4/4", [makeEvent(null, 12), melody(36, 0), makeEvent(null, 24), melody(24, 0)]);
  assert.deepEqual(extract(a).pattern?.steps.map(step => step.action), [
    "skip", "pluck", "hold", "hold", "skip", "skip", "pluck", "hold",
  ]);
});

test("带切音、重音的编排可提取回节奏训练，切音后空拍不延响，训练不重复打击", () => {
  const pattern = rhythmPresets("4/4")[3];
  pattern.steps[3] = { action: "skip" };
  const a = appendAccompaniment(EMPTY_ARRANGEMENT, {
    bars: [["C"]], pattern, repeat: 2, label: "副歌",
  });
  const plan = buildPlayback(a);
  const order = buildPickingOrder(plan, a, 0);
  const result = extractRhythm(order, plan.bars[1], a.meter);
  assert.deepEqual(result.pattern?.steps.map(s => [s.action, s.accent]),
    pattern.steps.map(s => [s.action, s.accent]));
  const converted = patternMusic(result.pattern!, C, 92);
  assert.deepEqual(converted.errors, []);
  assert.deepEqual(converted.muted, [24, 72]);
  assert.deepEqual(converted.accents, [0, 24, 60, 72]);
  const picks = buildPickingOrder(buildPlayback(converted.music), converted.music, 0);
  assert.ok(picks.groups.every(g => !g.muted && !g.accent));
  assert.deepEqual(picksFor(order, 24, 60), { groups: [], sustained: [] });
});

test("不把击勾滑或掌根闷音改写成普通拨弦，也不把局部重音扩大到整格", () => {
  const e = melody(96, 0, 24);
  const a = music("4/4", [e]);
  for (const [technique, fret, reason] of [
    ["hammer", 9, /击弦/], ["pull", 0, /勾弦/], ["slide", 5, /滑音/], ["palm", 7, /闷音/],
  ] as const) {
    e.notes![1] = { ...e.notes![1], technique, fret };
    assert.match(extract(a).reason!, reason);
  }
  e.notes![1] = { offsetTick: 0, stringIndex: 4, fret: 2, accent: true };
  assert.match(extract(a).reason!, /部分弦/);
  e.notes![0].accent = true;
  assert.equal(extract(a).pattern?.steps[0].accent, true);
});

test("跨小节延音开头不补拨，纯延音或空小节无法提取", () => {
  const start = melody(96, 0);
  start.notes![0].tieToNext = true;
  const a = music("4/4", [start], [melody(96, 0)], [makeEvent(null, 96)]);
  assert.match(extract(a, 1).reason!, /延音/);
  assert.match(extract(a, 2).reason!, /没有/);
  a.sections[0].bars[1].events = [melody(96, 0, 48)];
  assert.deepEqual(extract(a, 1).pattern?.steps.map(step => step.action), [
    "skip", "skip", "pluck", "hold",
  ]);
});

test("超出同拨弦数、过密及混合网格无法无损提取时给出原因", () => {
  assert.match(extract(music("4/4", [makeEvent(C, 96)])).reason!, /同拨/);
  for (const ticks of [[0, 3], [0, 8, 12], [0, 8, 90]]) {
    const result = extract(music("4/4", [melody(96, ...ticks)]));
    assert.equal(result.pattern, undefined);
    assert.match(result.reason!, /网格/);
  }
});

test("专项首尾两端均检查裁切范围，完整的中间小节正常提取", () => {
  const a = music("3/4", [melody(24, 0), melody(48, 0)], [melody(72, 0, 8)]);
  const plan = buildDrillPlayback(a, buildPlayback(a), { startTick: 24, endTick: 168 });
  assert.match(extract(a, 0, plan).reason!, /完整小节/);
  assert.equal(extract(a, 1, plan).pattern?.stepTicks, 8);
  assert.match(extract(a, 2, plan).reason!, /完整小节/);
});
