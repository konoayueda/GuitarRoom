import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPlayback, EMPTY_ARRANGEMENT, makeEvent, type Arrangement, type ArrangementEvent,
} from "../lib/arrangement";
import { CHORDS } from "../lib/chords";
import { buildDrillPlayback } from "../lib/drill-playback";
import {
  buildScoreTargets, scorePerformance, type ScoreTarget,
} from "../lib/performance-score";
import { blankPattern, patternMusic } from "../lib/rhythm-pattern";

const [C, Am] = CHORDS;
const score = (...bars: ArrangementEvent[][]): Arrangement => ({
  ...EMPTY_ARRANGEMENT, bpm: 120, sections: [{
    id: "a", label: "主歌", repeat: 1,
    bars: bars.map((events, index) => ({ id: "bar" + index, events })),
  }],
});
const single = (ms: number): ScoreTarget =>
  ({ ms, bar: 1, tick: 0, strings: [1], kind: "single", midi: 69 });
const chord = (ms: number): ScoreTarget =>
  ({ ms, bar: 1, tick: 0, strings: [5, 4, 3, 2, 1], kind: "chord" });

test("跟练选段按反复次序评分，扫弦与同拨只记一次，单音使用手写品位与变调夹实音", () => {
  const music = score([makeEvent(null, 96)], [
    { ...makeEvent(C, 24), stroke: "up" },
    { ...makeEvent(C, 24), notes: [
      { stringIndex: 5, offsetTick: 0, fret: 3 },
      { stringIndex: 3, offsetTick: 12, fret: 2 },
      { stringIndex: 4, offsetTick: 12, fret: 1 },
    ] },
    { ...makeEvent(Am, 24), stroke: "down" },
    makeEvent(null, 24),
  ]);
  music.sections[0].repeat = 2;
  const plan = buildPlayback(music, { from: "bar1", to: "bar1" });
  const targets = buildScoreTargets(plan, music, 2);
  assert.deepEqual(targets.map(t => t.bar), Array(8).fill(2));
  assert.deepEqual(targets.map(t => t.ms), [0, 500, 750, 1000, 2000, 2500, 2750, 3000]);
  assert.deepEqual(targets.slice(0, 4).map(t => [t.kind, t.strings, t.midi]), [
    ["chord", [1, 2, 3, 4, 5], undefined], ["single", [1], 69],
    ["chord", [3, 2], undefined], ["chord", [5, 4, 3, 2, 1], undefined],
  ]);
  const slower = buildScoreTargets(plan, { ...music, bpm: 67.5 }, 0);
  assert.ok(Math.abs(slower[1].ms - 60000 / 67.5) < 1e-6);
  assert.equal(slower[1].midi, 67);
});

test("跨小节延音只评首拨，独立选中延音所在的小节时重新起音", () => {
  const note = { stringIndex: 1, offsetTick: 0, fret: 0, marker: "cross" as const, durationTicks: 96 };
  const music = score([{ ...makeEvent(C, 96), notes: [{ ...note, tieToNext: true }] }],
    [{ ...makeEvent(C, 96), notes: [note] }]);
  const all = buildScoreTargets(buildPlayback(music), music, 0);
  assert.deepEqual(all.map(t => [t.bar, t.ms, t.midi]), [[1, 0, 48]]);
  const chosen = buildPlayback(music, { from: "bar1", to: "bar1" });
  assert.deepEqual(buildScoreTargets(chosen, music, 0).map(t => [t.bar, t.ms, t.midi]), [[2, 0, 48]]);
});

test("击、勾、滑不要求重新起音，可容忍连奏产生的一次瞬态，切音只评节奏", () => {
  const music = score([{ ...makeEvent(C, 96), notes: [
    { stringIndex: 1, fret: 0, offsetTick: 0, durationTicks: 12 },
    { stringIndex: 1, fret: 2, offsetTick: 12, durationTicks: 12, technique: "hammer" },
    { stringIndex: 1, fret: 4, offsetTick: 24, durationTicks: 12, technique: "slide" },
    { stringIndex: 1, fret: 0, offsetTick: 36, durationTicks: 12, technique: "pull" },
    { stringIndex: 2, fret: 0, offsetTick: 48, durationTicks: 24, technique: "mute" },
    { stringIndex: 1, fret: 0, offsetTick: 72, durationTicks: 24, technique: "palm" },
  ] }]);
  const targets = buildScoreTargets(buildPlayback(music), music, 0, [48]);
  assert.deepEqual(targets.map(t => [t.ms, t.kind, t.midi]), [
    [0, "single", 45], [1000, "mute", undefined], [1500, "single", 45],
  ]);
  assert.deepEqual(targets[0].legatoMs, [250, 500, 750]);
  const grade = (...strokes: number[]) => scorePerformance(targets,
    [0, ...strokes, 1000, 1500].map(ms => ({ ms: ms + 70, hz: 110 })), { latencyMs: 70 });
  assert.equal(grade().total, 100);
  assert.equal(grade(260, 490, 750).total, 100);
  assert.equal(grade(260, 285, 490).extra, 1);
  assert.equal(grade(360).extra, 1);
  assert.equal(grade().pitchExpected, 2);
});

test("连奏与拨弦重叠时只考察拨弦节奏，选段从目标音开始则按普通起音评分", () => {
  const music = score(
    [{ ...makeEvent(C, 96), notes: [{ stringIndex: 1, offsetTick: 0, fret: 0, durationTicks: 96 }] }],
    [{ ...makeEvent(C, 96), notes: [
      { stringIndex: 1, offsetTick: 0, fret: 2, technique: "hammer" },
      { stringIndex: 3, offsetTick: 0, fret: 0 },
    ] }],
  );
  const targets = buildScoreTargets(buildPlayback(music), music, 1);
  assert.deepEqual(targets[1].strings, [3]);
  assert.deepEqual(targets[1].legatoStrings, [5]);
  assert.equal(targets[1].kind, "chord");
  const chosen = buildPlayback(music, { from: "bar1", to: "bar1" });
  assert.deepEqual(buildScoreTargets(chosen, music, 1)[0].strings, [5, 3]);
});

test("自然泛音保留触弦品位，按实际泛音和变调夹后的音高评分", () => {
  const music = score([{ ...makeEvent(C, 96), notes: [
    { stringIndex: 0, fret: 5, offsetTick: 0, durationTicks: 96, technique: "harmonic" },
  ] }]);
  const targets = buildScoreTargets(buildPlayback(music), music, 5);
  assert.equal(targets[0].harmonicFret, 5);
  assert.equal(targets[0].midi, 69);
  assert.equal(scorePerformance(targets, [{ ms: 0, hz: 440 }]).total, 100);
});

test("跨选段首尾的换指专项按裁切后的起点和实际小节号对齐", () => {
  const music = score([makeEvent(C, 24), makeEvent(null, 72)], [makeEvent(null, 72), makeEvent(Am, 24)]);
  const plan = buildDrillPlayback(music, buildPlayback(music), { startTick: 168, endTick: 216 });
  const targets = buildScoreTargets(plan, music, 0);
  assert.deepEqual(targets.map(t => [t.bar, t.ms, t.tick]), [[2, 0, 0], [1, 500, 24]]);
  const perfect = scorePerformance(targets, [{ ms: 0 }, { ms: 500 }]);
  assert.equal(perfect.total, 100);
  assert.equal(perfect.pitch, null);
});

test("6/8 节奏型中的切音只评起音，延续与空挥不要求重拨，无效切音不重复计算", () => {
  const { music, muted } = patternMusic({
    ...blankPattern("6/8"),
    steps: [{ action: "bass" }, { action: "hold" }, { action: "mute" },
      { action: "down" }, { action: "skip" }, { action: "mute" }],
  }, Am, 120);
  const targets = buildScoreTargets(buildPlayback(music), music, 0, [...muted, -1, 24, 36, 72]);
  assert.deepEqual(targets.map(t => [t.kind, t.ms]), [
    ["single", 0], ["mute", 500], ["chord", 750], ["mute", 1250],
  ]);
  const result = scorePerformance(targets, targets.map(t => ({ ms: t.ms, hz: 110 })));
  assert.equal(result.total, 100);
  assert.equal(result.pitchExpected, 1);
  assert.deepEqual(result.rows.map(r => r.pitch), ["correct", "skip", "skip", "skip"]);
});

test("迟到补偿、A4 校准与实测音分分别计算，错八度不视为同音", () => {
  const input = [0, -50, 50, 51, -1200].map((cents, i) =>
    ({ ms: 500 * i + 90, hz: 442 * 2 ** (cents / 1200) }));
  const result = scorePerformance(input.map((_, i) => single(500 * i)), input, { latencyMs: 90, a4: 442 });
  assert.equal(result.meanOffsetMs, 0);
  assert.deepEqual(result.rows.map(r => Math.round(r.cents!)), [0, -50, 50, 51, -1200]);
  assert.equal(result.onTime, 5);
  assert.equal(result.pitchCorrect, 3);
  assert.equal(result.pitchWrong, 2);
  assert.equal(result.pitch, 60);
  assert.equal(result.rhythm, 100);
  assert.equal(result.total, 84);
});

test("一对一按时间就近匹配，音高不参与挑选，漏弹与多弹都扣分，原输入不变", () => {
  const input = [{ ms: 1500, hz: 440 }, { ms: 12, hz: 440 }, { ms: -5, hz: 220 }];
  const result = scorePerformance([single(0), single(500), single(1500)], input);
  assert.deepEqual(input.map(n => n.ms), [1500, 12, -5]);
  assert.equal(result.matched, 2);
  assert.equal(result.missed, 1);
  assert.equal(result.extra, 1);
  assert.equal(result.rows[0].pitch, "wrong");
  assert.equal(result.rows[1].timing, "miss");
  assert.equal(result.meanOffsetMs, -2.5);
  assert.equal(result.pitch, 33);
  assert.equal(result.rhythm, 50);
  assert.equal(result.total, 40);
});

test("相邻拍距限制提前与滞后容差，稀疏拍点仍有上限，正好处于中点的弹奏不复用", () => {
  const targets = [0, 120, 1000, 2000].map(chord);
  const result = scorePerformance(targets, [{ ms: 40 }, { ms: 100 }, { ms: 900 }, { ms: 2151 }]);
  assert.deepEqual(result.rows.map(r => r.timing), ["late", "onTime", "early", "miss"]);
  assert.deepEqual([result.late, result.onTime, result.early, result.missed, result.extra], [1, 1, 1, 1, 1]);
  assert.equal(result.rhythm, 40);
  const pair = targets.slice(0, 2);
  assert.equal(scorePerformance(pair, [{ ms: 60 }]).matched, 1);
  assert.equal(scorePerformance(pair, [{ ms: 0 }, { ms: 60 }]).matched, 2);
  assert.equal(scorePerformance(pair, [{ ms: 61 }]).rows[1].timing, "early");
});

test("无可信基频时只能获得节奏分，静音、无效时间或无目标时不给分数", () => {
  const targets = [single(0), single(500), single(1000)];
  const weak = scorePerformance(targets, [{ ms: 0 }, { ms: 500, hz: Infinity }, { ms: 1000, hz: 0 }]);
  assert.equal(weak.pitchUnknown, 3);
  assert.equal(weak.pitch, 0);
  assert.equal(weak.total, 60);
  const empty = buildScoreTargets(buildPlayback(EMPTY_ARRANGEMENT), EMPTY_ARRANGEMENT, 0);
  for (const result of [
    scorePerformance(targets, []), scorePerformance(targets, [{ ms: NaN, hz: 440 }]),
    scorePerformance(empty, [{ ms: 0 }]),
  ]) {
    assert.deepEqual([result.total, result.rhythm, result.pitch, result.meanOffsetMs], [null, null, null, null]);
  }
  assert.equal(scorePerformance(targets, [{ ms: 250 }]).total, 0);
});

test("长谱含两万次拨弦时仍逐格匹配，额外输入与稳定偏移可独立统计", () => {
  const targets = Array.from({ length: 20_000 }, (_, i) => chord(i * 125));
  const input = targets.flatMap(t => [{ ms: t.ms + 30 }, { ms: t.ms + 20 }]);
  const result = scorePerformance(targets, input);
  assert.equal(result.onTime, targets.length);
  assert.equal(result.extra, targets.length);
  assert.equal(result.meanOffsetMs, 20);
  assert.equal(result.total, 50);
});
