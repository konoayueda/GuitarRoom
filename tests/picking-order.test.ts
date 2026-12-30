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
import { CHORDS, TUNING } from "../lib/chords";
import { buildDrillPlayback } from "../lib/drill-playback";
import { buildPickingOrder, picksFor } from "../lib/picking-order";

const [C, Am, G] = CHORDS;
const bar = (id: string, ...events: ArrangementBar["events"]) => ({ id, events });
const music = (...bars: ArrangementBar[]) => arrangementSchema.parse({
  ...EMPTY_ARRANGEMENT, sections: [{ id: "s", label: "主歌", bars, repeat: 1 }],
});

// Compare against the player's attack list, including note merges and gates.
function checkedOrder(a: Arrangement, plan = buildPlayback(a), capo = 0) {
  const order = buildPickingOrder(plan, a, capo);
  const played = buildPlaybackAttacks(plan, a, capo)
    .sort((x, y) => x.startTick - y.startTick || x.delaySeconds - y.delaySeconds);
  assert.deepEqual(
    order.groups.flatMap(g => g.notes.map(n => [
      g.tick, n.string, TUNING[6 - n.string] + n.fret + capo, n.endTick,
    ])),
    played.map(n => [n.startTick, 6 - n.stringIndex, n.midi, n.startTick + n.gateTicks]),
  );
  return order;
}

test("自动分解按实际弦序分组，变调夹和临时倍速不改变指板品位与谱内拍点", () => {
  const a = music(bar("a", makeEvent(C, 96)), bar("b", makeEvent(Am, 96)));
  a.pattern = "arpeggio";
  for (const rate of [0.5, 0.75, 1]) {
    const order = checkedOrder({ ...a, bpm: a.bpm * rate }, buildPlayback(a), 3);
    const { groups, sustained } = picksFor(order, 96, 192);
    assert.deepEqual(sustained, []);
    assert.deepEqual(groups.map(g => g.tick), [96, 108, 120, 132, 144, 156, 168, 180]);
    assert.deepEqual(groups.map(g => g.notes[0].string), [5, 3, 2, 1, 2, 3, 4, 5]);
    assert.deepEqual(groups[0].notes, [{ string: 5, fret: 0, endTick: 96 + 21.6 }]);
    assert.equal(groups[1].notes[0].fret, 2);
    assert.deepEqual(picksFor(order, 108, 120).sustained, groups[0].notes);
    assert.ok(groups.every(g => g.stroke === "pluck" && g.notes.length === 1));
  }
});

test("上下扫弦分别按低弦至高弦与逆序展示，同拍多弦只要求一次落指", () => {
  const down = makeEvent(C, 24);
  delete down.stroke; // Older arrangements inherit the strumming pattern.
  const up = makeEvent(C, 24);
  up.stroke = "up";
  const written = makeEvent(Am, 24);
  written.stroke = "up";
  written.notes = [3, 5, 1].map(stringIndex => ({
    offsetTick: 0, stringIndex, fret: 0, marker: "cross",
  }));
  const a = music(bar("a", down, up, makeEvent(C, 24), written));
  assert.deepEqual(checkedOrder(a).groups.map(g => [g.tick, g.stroke, g.notes.map(n => n.string)]), [
    [0, "down", [5, 4, 3, 2, 1]],
    [24, "up", [1, 2, 3, 4, 5]],
    [48, "pluck", [5, 4, 3, 2, 1]],
    [72, "up", [1, 3, 5]],
  ]);
});

test("手写品位优先，× 沿用本谱指型，空拍、无伴奏的和弦标记不生成拨弦", () => {
  const written = makeEvent(C, 48);
  written.notes = [
    { stringIndex: 1, fret: 0, marker: "cross", offsetTick: 12 },
    { stringIndex: 4, fret: 7, offsetTick: 12 },
    { stringIndex: 4, fret: 8, offsetTick: 24 },
  ];
  const silent = makeEvent(Am, 24);
  silent.notes = [];
  const a = music(bar("a", makeEvent(null, 24), written, silent));
  const order = checkedOrder(a);
  assert.deepEqual(picksFor(order, 0, 36), { groups: [], sustained: [] });
  assert.deepEqual(picksFor(order, 36, 48).groups, [{
    tick: 36, stroke: "pluck", notes: [
      { string: 5, fret: 3, endTick: 72 }, { string: 2, fret: 7, endTick: 48 },
    ],
  }]);
  assert.deepEqual(picksFor(order, 48, 72).sustained, [{ string: 5, fret: 3, endTick: 72 }]);
  assert.deepEqual(picksFor(order, 72, 96), { groups: [], sustained: [] });
  assert.deepEqual(picksFor(order, 49, 49), { groups: [], sustained: [] });
});

test("跨小节延音只提示保持，再次拨弦和选段首音按实际播放处理", () => {
  const first = makeEvent(C, 24), second = makeEvent(Am, 48);
  const tied = { stringIndex: 4, offsetTick: 0, fret: 1, durationTicks: 24 };
  first.notes = [{ ...tied, tieToNext: true }];
  second.notes = [
    tied,
    { stringIndex: 1, offsetTick: 0, fret: 0, durationTicks: 12 },
    { ...tied, offsetTick: 24 },
  ];
  const a = music(
    bar("a", makeEvent(null, 72), first),
    bar("b", second, makeEvent(G, 48)),
  );
  a.sections[0].repeat = 2;
  const full = buildPlayback(a);
  const order = checkedOrder(a, full);
  for (const start of [96, 288]) {
    const next = picksFor(order, start, start + 24);
    assert.deepEqual(next.sustained, [{ string: 2, fret: 1, endTick: start + 24 }]);
    assert.deepEqual(next.groups[0].notes, [{ string: 5, fret: 0, endTick: start + 12 }]);
    assert.deepEqual(picksFor(order, start + 24, start + 48).sustained, []);
  }
  const clip = buildDrillPlayback(a, full, { startTick: 96, endTick: 192 });
  const start = picksFor(checkedOrder(a, clip), 0, 24);
  assert.deepEqual(start.sustained, []);
  assert.deepEqual(start.groups[0].notes.map(n => n.string), [5, 2]);
});

test("选段的段落反复和专项首尾回绕使用各自的绝对时间，尾音不越界", () => {
  const last = makeEvent(Am, 24);
  last.notes = [{ stringIndex: 3, offsetTick: 0, fret: 2, sustainTicks: 48 }];
  const a = music(
    bar("a", makeEvent(G, 96)),
    bar("b", makeEvent(C, 24), last, makeEvent(null, 48)),
  );
  a.sections[0].repeat = 2;
  const selected = buildPlayback(a, { from: "b", to: "b" });
  const order = checkedOrder(a, selected);
  assert.deepEqual(order.groups.map(g => g.tick), [0, 24, 96, 120]);
  assert.deepEqual(picksFor(order, 144, 192).sustained, [{ string: 3, fret: 2, endTick: 168 }]);
  const drill = buildDrillPlayback(a, selected, { startTick: 120, endTick: 240 });
  const wrapped = checkedOrder(a, drill);
  assert.deepEqual(wrapped.groups.map(g => g.tick), [0, 72, 96]);
  assert.equal(wrapped.groups[2].notes[0].endTick, 120);
  assert.deepEqual(picksFor(wrapped, 120, 144), { groups: [], sustained: [] });
  assert.deepEqual(picksFor(wrapped, 0, 24).sustained, []);
});
