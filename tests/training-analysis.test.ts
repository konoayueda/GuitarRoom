import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPlayback, EMPTY_ARRANGEMENT, makeEvent, type Arrangement, type ArrangementEvent,
} from "../lib/arrangement";
import { CHORDS, type Chord } from "../lib/chords";
import { buildDrillPlayback } from "../lib/drill-playback";
import { buildPickingOrder } from "../lib/picking-order";
import { analyzeTraining, pairKey } from "../lib/training-analysis";

const [C, Am, G] = CHORDS;
const F = CHORDS.find(c => c.name === "F")!;
const highAm = CHORDS.find(c => c.name === "Am" && c.frets[0] === 5)!;
const full = (chord: Chord | null) => makeEvent(chord, 96);
function score(...bars: ArrangementEvent[][]): Arrangement {
  return {
    ...EMPTY_ARRANGEMENT, bpm: 120,
    sections: [{
      id: "a", label: "主歌", repeat: 1,
      bars: bars.map((events, i) => ({ id: "bar" + i, events })),
    }],
  };
}
const analyze = (music: Arrangement, loop = false) =>
  analyzeTraining(buildPlayback(music), music, 0, loop);

test("换指对按方向、弦品及手指区分，换名、谱面 ID 和 Capo 不改变同一项", () => {
  const alternate = { ...Am, fingers: [0, 0, 2, 4, 1, 0] };
  assert.notEqual(pairKey(C, Am), pairKey(Am, C));
  assert.notEqual(pairKey(C, Am), pairKey(C, highAm));
  assert.notEqual(pairKey(C, Am), pairKey(C, alternate));
  assert.equal(pairKey(C, Am), pairKey({ ...C, name: "自定义" }, structuredClone(Am)));
  const music = score([full(C)], [full(Am)], [full(C)], [full(highAm)]);
  const before = structuredClone(music);
  const pairs = analyze(music);
  assert.deepEqual(pairs, analyzeTraining(buildPlayback(music), music, 3, false));
  assert.equal(new Set(pairs.map(p => p.key)).size, 3);
  assert.deepEqual(music, before);
});

test("换把、横按与动作较多的换指优先，建议速度和星级遵守范围", () => {
  const pairs = analyze(score([full(C)], [full(Am)], [full(C)], [full(highAm)]));
  const hardest = pairs[0];
  assert.equal(hardest.key, pairKey(C, highAm));
  assert.match(hardest.reasons.join(" "), /换把/);
  assert.match(hardest.reasons.join(" "), /横按/);
  assert.match(hardest.reasons.join(" "), /首拨/);
  const easy = pairs.find(p => p.key === pairKey(C, Am))!;
  assert.match(easy.reasons.join(" "), /无名指/);
  assert.ok(hardest.startBpm < easy.startBpm);
  for (const [i, p] of pairs.entries()) {
    assert.ok(p.stars >= 1 && p.stars <= 5 && Number.isInteger(p.stars));
    assert.ok(p.score >= 0 && p.score <= 100);
    if (i) assert.ok(pairs[i - 1].score >= p.score);
  }
  for (const bpm of [30, 39, 40, 46, 120, 240]) {
    const [p] = analyze({ ...score([full(C)], [full(highAm)]), bpm });
    assert.ok(p.startBpm <= bpm && p.startBpm >= Math.min(40, bpm));
  }
});

test("段落反复按真实次数统计，同一换指保留更紧凑的小节内位置", () => {
  const music = score(
    [makeEvent(C, 48), makeEvent(Am, 48)],
    [makeEvent(C, 6), makeEvent(Am, 90)],
  );
  music.sections[0].repeat = 2;
  const plan = buildPlayback(music);
  const pairs = analyzeTraining(plan, music, 0, false);
  const selected = pairs.find(p => p.key === pairKey(C, Am))!;
  assert.equal(selected.occurrences, 4);
  assert.equal(selected.from.event.bar.number, 2);
  assert.equal(selected.from.event.bar.sectionPass, 1);
  assert.equal(selected.from.startTick, 96);
  assert.equal(selected.to.startTick, 102);
  assert.match(selected.reasons.join(" "), /¼ 拍/);
  assert.equal(pairs.find(p => p.key === pairKey(Am, C))?.occurrences, 3);
  assert.equal(analyze(music, true).find(p => p.key === pairKey(Am, C))?.occurrences, 4);
});

test("时距相同时，首拨需要更多手指的出现位置优先", () => {
  const single = { ...full(F), notes: [{ offsetTick: 0, stringIndex: 0, fret: 1 }] };
  const music = score([full(G)], [single], [full(G)], [full(F)]);
  const pair = analyze(music).find(p => p.key === pairKey(G, F))!;
  assert.equal(pair.occurrences, 2);
  assert.equal(pair.from.event.bar.number, 3);
  assert.match(pair.reasons.join(" "), /首拨调整 4 根手指/);
});

test("选段回绕只练 B 到 A，真实切片不夹带范围外的小节", () => {
  const music = score([full(G)], [full(Am)], [full(F)], [full(C)]);
  const plan = buildPlayback(music, { from: "bar1", to: "bar2" });
  assert.equal(analyzeTraining(plan, music, 0, false).length, 1);
  const pairs = analyzeTraining(plan, music, 0, true);
  assert.equal(pairs.length, 2);
  const wrapped = pairs.find(p => p.wraps)!;
  assert.equal(wrapped.key, pairKey(F, Am));
  const drill = buildDrillPlayback(music, plan, {
    startTick: wrapped.from.startTick, endTick: wrapped.to.endTick + plan.totalTicks,
  });
  assert.deepEqual(drill.bars.map(b => b.number), [3, 2]);
  assert.equal(drill.totalTicks, 192);
});

test("连续同形只取换指前后两个小节，首尾同形不产生额外换指", () => {
  const [p] = analyze(score([full(C)], [full(C)], [full(Am)], [full(Am)]));
  assert.equal(p.from.event.bar.number, 2);
  assert.equal(p.to.event.bar.number, 3);
  assert.deepEqual([p.from.startTick, p.to.endTick], [96, 288]);
  const loop = analyze(score([full(C)], [full(Am)], [full(C)]), true);
  assert.equal(loop.length, 2);
  assert.ok(loop.every(item => item.occurrences === 1 && !item.wraps));
});

test("纯休止、无和弦、缺失发声依据、跨空白或互斥指号均不推荐", () => {
  const muted = { ...full(Am), notes: [] };
  const different = { ...full(Am), notes: [{ offsetTick: 0, stringIndex: 5, fret: 16 }] };
  const contradictory = { ...Am, fingers: [0, 0, 2, 1, 1, 0] };
  for (const music of [
    score(), score([full(null)]), score([full(C)]), score([full(C)], [muted]),
    score([muted], [full(C)]), score([full(C)], [different]), score([full(C)], [full(contradictory)]),
    score([full(C)], [full({ ...C, name: "同位别名" })]),
    score([full(C)], [full(null)], [full(Am)], [full(null)]),
  ]) assert.deepEqual(analyze(music, true), []);
  const incomplete = { ...Am, fingers: [0, 0, 2, 0, 1, 0] };
  const [p] = analyze(score([full(C)], [full(incomplete)]));
  assert.match(p.reasons.join(" "), /指号未全/);
  assert.doesNotMatch(p.reasons.join(" "), /无名指/);
});

test("仅延音没有新拨弦，按住的音与落指冲突时也不安排专项", () => {
  const note = { stringIndex: 4, fret: 1, offsetTick: 0, durationTicks: 96 };
  const tied = { ...full(C), notes: [{ ...note, tieToNext: true }] };
  assert.deepEqual(analyze(score([tied], [{ ...full(Am), notes: [note] }])), []);
  const crossing = { ...note, stringIndex: 1, fret: 3 };
  const ringing = { ...full(C), notes: [{ ...crossing, tieToNext: true }] };
  const conflict = { ...full(Am), notes: [crossing,
    { stringIndex: 3, fret: 2, offsetTick: 12, durationTicks: 12 }] };
  assert.deepEqual(analyze(score([ringing], [conflict])), []);
});

test("反复后同一标记可能重新起音，段落末次还可能改接另一个和弦", () => {
  const note = { stringIndex: 4, fret: 1, offsetTick: 0, durationTicks: 96 };
  const music = score([{ ...full(Am), notes: [{ ...note, tieToNext: true }] }]);
  music.sections.push({
    id: "b", label: "反复", repeat: 2, bars: [
      { id: "b1", events: [{ ...full(C), notes: [note] }] },
      { id: "b2", events: [full(Am)] },
    ],
  });
  const change = analyze(music).find(p => p.key === pairKey(C, Am))!;
  assert.equal(change.occurrences, 1);
  assert.equal(change.from.event.bar.sectionPass, 2);
  music.sections.shift();
  music.sections.push({
    id: "c", label: "尾奏", repeat: 1,
    bars: [{ id: "c1", events: [{ ...full(F), notes: [] }] }],
  });
  assert.ok(!analyze(music).some(p => p.to.chord.name === "F"));
});

test("拍号决定显示的拍数，原速越快同一动作越紧迫", () => {
  const music = score([makeEvent(C, 12), makeEvent(Am, 60)]);
  music.meter = "6/8";
  const [fast] = analyze(music);
  const [slow] = analyze({ ...music, bpm: 60 });
  assert.ok(fast.score > slow.score);
  assert.match(fast.reasons.join(" "), /相隔 1 拍/);
  const [quarter] = analyze({ ...music, meter: "3/4" });
  assert.match(quarter.reasons.join(" "), /相隔 ½ 拍/);
});

test("128 小节反复 8 遍时复用同一份拨弦顺序，输出保持去重", () => {
  const music: Arrangement = {
    ...EMPTY_ARRANGEMENT,
    sections: Array.from({ length: 4 }, (_, i) => ({
      id: "s" + i, label: "段落", repeat: 8,
      bars: Array.from({ length: 32 }, (_, j) => ({
        id: i + "/" + j, events: [makeEvent(C, 48), makeEvent(Am, 48)],
      })),
    })),
  };
  const plan = buildPlayback(music);
  const order = buildPickingOrder(plan, music, 0);
  const pairs = analyzeTraining(plan, music, 0, true, order);
  assert.equal(pairs.length, 2);
  assert.deepEqual(pairs.map(p => p.occurrences), [1024, 1024]);
});
