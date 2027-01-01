import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPlayback, EMPTY_ARRANGEMENT, makeEvent, type Arrangement, type ArrangementEvent,
} from "../lib/arrangement";
import { CHORDS } from "../lib/chords";
import { buildDrillPlayback } from "../lib/drill-playback";
import { buildPickingOrder, type PickGroup } from "../lib/picking-order";
import { rightHandBar, rightHandCue } from "../lib/right-hand";

const [C] = CHORDS;
const music = (...bars: ArrangementEvent[][]): Arrangement => ({
  ...EMPTY_ARRANGEMENT, sections: [{
    id: "s", label: "主歌", repeat: 1, bars: bars.map((events, i) => ({ id: String(i), events })),
  }],
});
const picked = (duration: number, ...strings: number[]): ArrangementEvent => ({
  ...makeEvent(C, duration),
  notes: strings.map(s => ({ offsetTick: 0, stringIndex: 6 - s, fret: 0, durationTicks: duration })),
});
const group = (...strings: number[]): PickGroup => ({
  tick: 0, stroke: "pluck", notes: strings.map(string => ({ string, fret: 0, endTick: 12 })),
});
function slots(a: Arrangement, plan = buildPlayback(a)) {
  const order = buildPickingOrder(plan, a, 2);
  return (i = 0, alternate = false) =>
    rightHandBar(order, plan.bars[i], a.meter, alternate ? "alternate" : "standard");
}

test("标准 PIMA 分弦，交替仅作用于单拨高音，低音同拨冲突不分配重复的拇指", () => {
  const cues = [6, 5, 4, 3, 2, 1].map(string => rightHandCue(group(string)));
  assert.deepEqual(cues.map(c => c.symbol), ["P", "P", "P", "I", "M", "A"]);
  assert.deepEqual(cues.map(c => c.label), ["拇指", "拇指", "拇指", "食指", "中指", "无名指"]);
  assert.ok(cues.every((c, i) => c.kind === "single" && c.strings === String(6 - i)));
  assert.equal(rightHandCue(group(1), "alternate").symbol, "I");
  assert.equal(rightHandCue(group(3), "alternate", 3).symbol, "M");
  assert.equal(rightHandCue(group(4), "alternate", 3).symbol, "P");
  const pair = rightHandCue(group(5, 2), "alternate", 2);
  assert.equal(pair.symbol, "P+M");
  assert.equal(pair.strings, "5 + 2");
  assert.match(pair.detail, /拇指拨 5 弦.*中指拨 2 弦/);
  assert.equal(rightHandCue(group(4, 3, 2, 1)).symbol, "P+I+M+A");
  const conflict = rightHandCue(group(6, 4, 3));
  assert.equal(conflict.kind, "together");
  assert.equal(conflict.symbol, "同拨");
  assert.match(conflict.detail, /自行分配/);
});

test("上下扫只在起音点给一次方向，保留手写的实际过弦顺序", () => {
  const a = music([
    { ...makeEvent(C, 48), stroke: "down" },
    { ...picked(48, 3, 5, 1), stroke: "up" },
  ]);
  assert.deepEqual(slots(a)().map(s => [s.tick, s.kind, s.cue?.symbol, s.cue?.strings]), [
    [0, "attack", "↓", "5 → 4 → 3 → 2 → 1"], [24, "hold", undefined, undefined],
    [48, "attack", "↑", "1 → 3 → 5"], [72, "hold", undefined, undefined],
  ]);
});

test("交替按实际播放顺序跨小节、反复，跳转、切换模式不改变结果", () => {
  const a = music([picked(96, 1)], [picked(48, 3), picked(48, 2)]);
  a.sections[0].repeat = 2;
  const read = slots(a);
  const symbols = (i: number, alternate = true) => read(i, alternate).flatMap(s => s.cue?.symbol ?? []);
  assert.deepEqual(symbols(3), ["I", "M"]);
  assert.deepEqual(symbols(2), ["M"]);
  assert.deepEqual(symbols(1), ["M", "I"]);
  assert.deepEqual(symbols(0), ["I"]);
  assert.deepEqual(symbols(0, false), ["A"]);
  assert.deepEqual(symbols(3), ["I", "M"]);
});

test("低音、同拨、扫弦、完整休止后，交替重新从 I 起步", () => {
  const a = music([
    picked(6, 2), picked(6, 4), picked(6, 1), picked(6, 3, 2), picked(6, 1),
    { ...picked(6, 2, 1), stroke: "up" }, picked(6, 2), makeEvent(null, 6),
    picked(12, 1), picked(36, 1),
  ]);
  assert.deepEqual(slots(a)(0, true).map(s => s.cue?.symbol ?? s.kind), [
    "I", "P", "I", "I+M", "I", "↑", "I", "rest", "I", "M", "hold",
  ]);
});

test("击勾滑显示左手动作，不消耗 I/M 交替，切音后重新起拨并显示闷音", () => {
  const a = music([{
    ...makeEvent(C, 96),
    notes: [
      { offsetTick: 0, stringIndex: 5, fret: 0, durationTicks: 12 },
      { offsetTick: 12, stringIndex: 5, fret: 3, durationTicks: 12, technique: "hammer" },
      { offsetTick: 24, stringIndex: 5, fret: 2, durationTicks: 12, technique: "pull" },
      { offsetTick: 36, stringIndex: 5, fret: 5, durationTicks: 12, technique: "slide" },
      { offsetTick: 48, stringIndex: 5, fret: 0, durationTicks: 12, sustainTicks: 48 },
      { offsetTick: 60, stringIndex: 2, fret: 0, durationTicks: 12, technique: "mute", accent: true },
      { offsetTick: 72, stringIndex: 4, fret: 0, durationTicks: 12, technique: "palm" },
    ],
  }]);
  const rows = slots(a)(0, true);
  const cues = rows.flatMap(s => s.cue ?? []);
  assert.deepEqual(cues.map(c => c.symbol), ["I", "击", "勾", "滑", "M", "切", "I"]);
  assert.ok(cues.slice(1, 4).every(c => c.kind === "legato" && /无需重拨/.test(c.detail)));
  assert.equal(cues[5].strings, "");
  assert.equal(cues[5].accent, true);
  assert.match(cues[6].detail, /掌根.*2 弦闷音/);
  assert.ok(rows.filter(s => s.tick >= 60).every(s => !s.ringing.length));
});

test("扫弦与连奏同拍时，先区分左手和右手动作，再按实际拨弦弦序提示", () => {
  const first = picked(24, 5);
  const next = { ...picked(72, 5, 4, 2), stroke: "up" as const };
  next.notes![0] = { ...next.notes![0], fret: 2, technique: "hammer" };
  const read = slots(music([first, next]))();
  assert.equal(read[1].cue?.symbol, "↑");
  assert.equal(read[1].cue?.strings, "2 → 4");
  assert.match(read[1].cue!.detail, /5 弦击弦.*无需重拨/);
});

test("泛音仍提示右手拨弦，保留谱上轻触点而非发声音高的品位", () => {
  const event = picked(96, 3);
  event.notes![0] = { ...event.notes![0], fret: 7, technique: "harmonic" };
  const cue = slots(music([event]))()[0].cue!;
  assert.equal(cue.symbol, "I");
  assert.match(cue.detail, /轻触 3 弦第 7 品丝上方/);
});

test("实际分解音、拍内三连和十六分不取整，音频门限不制造小数拍点", () => {
  const a = music([makeEvent(C, 96)]);
  a.pattern = "arpeggio";
  const arpeggio = slots(a)();
  assert.deepEqual(arpeggio.map(s => s.tick), [0, 12, 24, 36, 48, 60, 72, 84]);
  assert.deepEqual(arpeggio.map(s => s.cue?.symbol), ["P", "I", "M", "A", "M", "I", "P", "P"]);
  assert.deepEqual(arpeggio[2].ringing, [3]);
  const b = music([{
    ...makeEvent(C, 96),
    notes: [0, 8, 16, 24, 30, 36, 42].map(offsetTick =>
      ({ offsetTick, stringIndex: 5, fret: 3, durationTicks: offsetTick < 24 ? 8 : 6 })),
  }]);
  assert.deepEqual(slots(b)().map(s => s.beat), [
    "1", "1 + ⅓", "1 + ⅔", "2", "2 e", "2 &", "2 a", "3", "4",
  ]);
});

test("三拍空小节与六八拍脉冲、重拍、半拍休止按真实拍号显示", () => {
  const empty = music([makeEvent(null, 72)]);
  empty.meter = "3/4";
  assert.deepEqual(slots(empty)().map(s => [s.kind, s.tick, s.strong]), [
    ["rest", 0, true], ["rest", 24, false], ["rest", 48, false],
  ]);
  const a = music([{
    ...makeEvent(C, 72),
    notes: [
      { offsetTick: 0, stringIndex: 2, fret: 2, durationTicks: 6 },
      { offsetTick: 16, stringIndex: 5, fret: 0, durationTicks: 20 },
    ],
  }]);
  a.meter = "6/8";
  const result = slots(a)();
  assert.deepEqual(result.map(s => [s.beat, s.kind]), [
    ["1", "attack"], ["1 &", "rest"], ["2", "rest"], ["2 + ⅓", "attack"],
    ["3", "hold"], ["4", "rest"], ["5", "rest"], ["6", "rest"],
  ]);
  assert.deepEqual(result.filter(s => s.strong).map(s => s.tick), [0, 36]);
});

test("跨小节连音不重拨，另一根弦起音时分列延响，截断前一小节后重建首拨", () => {
  const first = picked(24, 2);
  first.notes![0].tieToNext = true;
  const second = picked(48, 2);
  second.notes!.push({ offsetTick: 24, stringIndex: 5, fret: 1, durationTicks: 24 });
  const a = music([makeEvent(null, 72), first], [second, picked(48, 2)]);
  const plan = buildPlayback(a);
  const full = slots(a, plan)(1, true);
  assert.deepEqual(full.map(s => [s.tick, s.kind, s.ringing, s.cue?.symbol]), [
    [96, "hold", [2], undefined], [120, "attack", [2], "M"],
    [144, "attack", [], "I"], [168, "hold", [2], undefined],
  ]);
  const cut = buildDrillPlayback(a, plan, { startTick: 96, endTick: 144 });
  assert.deepEqual(slots(a, cut)(0).map(s => s.cue?.strings), ["2", "1"]);
});

test("专项回绕保留小节内拍号并裁切前后边界", () => {
  const a = music([picked(36, 1), picked(60, 3)]);
  const drill = buildDrillPlayback(a, buildPlayback(a), { startTick: 36, endTick: 132 });
  const read = slots(a, drill);
  assert.deepEqual(read(0).map(s => [s.tick, s.offset, s.beat]), [
    [0, 36, "2 &"], [12, 48, "3"], [36, 72, "4"],
  ]);
  assert.deepEqual(read(1).map(s => [s.tick, s.offset, s.beat]), [
    [60, 0, "1"], [84, 24, "2"],
  ]);
});
