import assert from "node:assert/strict";
import { test } from "node:test";
import {
  arrangementSchema,
  buildPlayback,
  buildPlaybackAttacks,
  EMPTY_ARRANGEMENT,
  makeEvent,
  type Arrangement,
  type ArrangementBar,
} from "../lib/arrangement";
import { CHORDS } from "../lib/chords";
import { buildDrillPlayback } from "../lib/drill-playback";
import { vocalPlayback } from "../lib/vocal-score";

function score(bars: ArrangementBar[], repeat = 1, meter: Arrangement["meter"] = "4/4") {
  return arrangementSchema.parse({
    ...EMPTY_ARRANGEMENT,
    meter,
    sections: [{ id: "s", label: "练习", repeat, bars }],
  });
}

test("同小节的两个和弦单独起音，游标保留原拍位，唱音与吉他延音不越界", () => {
  const before = makeEvent(CHORDS[2], 24);
  const c = makeEvent(CHORDS[0], 24);
  const am = makeEvent(CHORDS[1], 24);
  const note = { stringIndex: 4, fret: 1, offsetTick: 0, durationTicks: 24 };
  before.notes = [{ ...note, tieToNext: true }];
  c.notes = [note];
  am.notes = [{ ...note, stringIndex: 3, fret: 2, sustainTicks: 48 }];
  const music = score([{
    id: "verse",
    events: [before, c, am, makeEvent(CHORDS[3], 24)],
    vocalNotes: [
      { id: "v1", tick: 0, degree: 1, octave: 0, durationTicks: 24, tieToNext: true },
      { id: "v2", tick: 24, degree: 1, octave: 0, durationTicks: 24 },
      { id: "v3", tick: 48, degree: 3, octave: 0, durationTicks: 36 },
      { id: "v4", tick: 84, degree: 5, octave: 0, durationTicks: 12 },
    ],
  }]);
  const full = buildPlayback(music);
  const original = structuredClone(full);
  const drill = buildDrillPlayback(music, full, { startTick: 24, endTick: 72 });
  assert.equal(drill.totalTicks, 48);
  assert.equal(drill.bars[0].startTick, -24);
  assert.equal(drill.events[0].event, full.events[1].event);
  assert.equal(drill.events[1].startTick - drill.events[1].bar.startTick, 48);
  assert.deepEqual(
    buildPlaybackAttacks(drill, music, 2).map(n => [n.midi, n.startTick, n.gateTicks]),
    [[62, 0, 24], [59, 24, 24]],
  );
  assert.deepEqual(
    vocalPlayback(music, drill).map(n => [n.id, n.startTick, n.gateTicks]),
    [["v2", 0, 24], ["v3", 24, 24]],
  );
  assert.deepEqual(full, original);
  assert.equal(vocalPlayback(music, full)[0].gateTicks, 48);
});

test("跨小节专项保留原谱的休止、单音、跨小节延音及 6/8 拍位", () => {
  const a = makeEvent(CHORDS[0], 12);
  const b = makeEvent(CHORDS[1], 24);
  const single = makeEvent(null, 12);
  single.notes = [{ stringIndex: 3, fret: 0, offsetTick: 0 }];
  const note = { stringIndex: 4, fret: 1, offsetTick: 0, durationTicks: 12 };
  a.notes = [{ ...note, tieToNext: true }];
  b.notes = [note];
  const music = score([
    { id: "one", events: [makeEvent(null, 60), a] },
    { id: "two", events: [b, makeEvent(null, 12), single, makeEvent(CHORDS[2], 24)] },
  ], 1, "6/8");
  const drill = buildDrillPlayback(music, buildPlayback(music), { startTick: 60, endTick: 120 });
  assert.deepEqual(drill.bars.map(b => [b.number, b.startTick, b.endTick]), [[1, -60, 12], [2, 12, 60]]);
  assert.deepEqual(drill.events.map(e => e.startTick), [0, 12, 36, 48]);
  assert.deepEqual(buildPlaybackAttacks(drill, music).map(n => [n.startTick, n.gateTicks]), [[0, 24], [48, 12]]);
});

test("按选段的演奏顺序衔接段落反复与循环末尾，保留原小节号和遍数", () => {
  const music = score(["a", "b", "c", "d"].map((id, i) => ({
    id,
    events: [makeEvent(CHORDS[i], 96)],
  })), 2);
  const full = buildPlayback(music, { from: "b", to: "c" });
  for (const [startTick, fromPass] of [[96, 1], [288, 2]]) {
    const drill = buildDrillPlayback(music, full, { startTick, endTick: startTick + 192 });
    assert.deepEqual(drill.bars.map(b => [b.number, b.sectionPass, b.occurrenceIndex]), [
      [3, fromPass, 0], [2, fromPass === 1 ? 2 : 1, 1],
    ]);
    assert.deepEqual(drill.events.map(e => [e.event.chord?.name, e.startTick]), [["G", 0], ["Am", 96]]);
  }
});

test("同一小节回绕时区分两次出现，保留正确的唱音和原始拍位", () => {
  const music = score([{
    id: "one",
    events: [makeEvent(CHORDS[0], 24), makeEvent(CHORDS[1], 48), makeEvent(CHORDS[2], 24)],
    vocalNotes: [0, 24, 72].map(tick => ({ id: "v" + tick, tick, degree: 3, octave: 0, durationTicks: 24 })),
  }]);
  const full = buildPlayback(music);
  const drill = buildDrillPlayback(music, full, { startTick: 72, endTick: 120 });
  assert.deepEqual(drill.events.map(e => [e.bar.occurrenceIndex, e.startTick - e.bar.startTick]), [[0, 72], [1, 0]]);
  assert.deepEqual(vocalPlayback(music, drill).map(n => n.id), ["v72", "v0"]);
});

test("失效或落在事件中间的范围不启动专项", () => {
  const music = score([{ id: "one", events: [makeEvent(CHORDS[0], 48), makeEvent(CHORDS[1], 48)] }]);
  for (const [startTick, endTick] of [[0, 36], [2, 96], [48, 48], [96, 144], [NaN, 96], [0, 288]]) {
    const drill = buildDrillPlayback(music, buildPlayback(music), { startTick, endTick });
    assert.deepEqual(drill, { totalTicks: 0, events: [], bars: [] });
  }
});
