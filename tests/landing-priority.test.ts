import assert from "node:assert/strict";
import { test } from "node:test";
import { arrangementSchema, buildPlayback, EMPTY_ARRANGEMENT, makeEvent, type ArrangementEvent } from "../lib/arrangement";
import { CHORDS, type Chord } from "../lib/chords";
import { landingOffset, landingPriority, priorityStrings } from "../lib/landing-priority";
import { buildPickingOrder } from "../lib/picking-order";

const [C, Am] = CHORDS;
const find = (name: string) => CHORDS.find(chord => chord.name === name)!;
const F = find("F");

function change(a: Chord, b: Chord, notes?: ArrangementEvent["notes"],
  stroke: ArrangementEvent["stroke"] = "pluck", before?: ArrangementEvent["notes"]) {
  const music = arrangementSchema.parse({
    ...EMPTY_ARRANGEMENT, pattern: "arpeggio",
    sections: [{ id: "s", label: "过门", repeat: 1, bars: [
      { id: "a", events: [{ ...makeEvent(a, 96), notes: before }] },
      { id: "b", events: [{ ...makeEvent(b, 96), notes, stroke }] },
    ] }],
  });
  const order = buildPickingOrder(buildPlayback(music), music, 0);
  return landingPriority(order, { chord: b, startTick: 96, endTick: 192 },
    { chord: a, startTick: 0, endTick: 96 });
}
const note = (string: number, fret: number, offsetTick = 0, durationTicks = 12) =>
  ({ stringIndex: 6 - string, fret, offsetTick, durationTicks });

test("C → Am 先松开无名指让 5 弦发声，半拍后再按 3 弦，不重复提示已保持的手指", () => {
  const plan = change(C, Am);
  assert.deepEqual([...priorityStrings(Am, plan.rows[0])], [5]);
  assert.deepEqual([...priorityStrings(Am, plan.rows[1])], [3]);
  assert.deepEqual(plan.priorities.map(row => [row.offset, row.tasks.map(t => [t.kind, t.string, t.finger])]), [
    [0, [["release", 5, 3]]], [12, [["land", 3, 3]]],
  ]);
  assert.equal(plan.rows[2].tasks[0].kind, "hold");
  assert.equal(landingOffset(12, "4/4"), "½ 拍");
  assert.equal(landingOffset(12, "6/8"), "1 拍");
  assert.equal(landingOffset(8, "3/4"), "⅓ 拍");
  assert.equal(landingOffset(21, "4/4"), "7/8 拍");
});

test("同拍拨弦和正反扫都只给一个到位时间，先后方向不能让松指消失", () => {
  for (const stroke of ["up", "down", "pluck"] as const) {
    const plan = change(C, Am, [note(5, 0, 12), note(3, 2, 12)], stroke);
    assert.equal(plan.priorities.length, 1);
    assert.equal(plan.rows[0].offset, 12);
    assert.deepEqual(plan.rows[0].tasks.map(t => t.kind).sort(), ["land", "release"]);
    assert.deepEqual([...priorityStrings(Am, plan.rows[0])], stroke === "up" ? [3, 5] : [5, 3]);
  }
});

test("同一弦反复落下、松开再落下，手写数字覆盖指型且不会补出没有弹的音", () => {
  const plan = change(C, Am, [note(3, 2), note(3, 0, 12), note(3, 2, 24), note(3, 4, 36)]);
  assert.deepEqual(plan.priorities.map(row => row.tasks[0].kind), ["land", "release", "land", "unmarked"]);
  assert.equal(plan.rows[1].tasks[0].finger, 3);
  assert.equal(plan.rows[3].tasks[0].finger, 0);
  assert.equal(plan.overrides, true);
  assert.deepEqual(change(C, Am, []).rows, []);
  assert.deepEqual([...priorityStrings(Am, plan.rows[3])], []);
});

test("G → F 建立横按时逐弦松开挡住低品的高品按点", () => {
  const plan = change(find("G"), F);
  assert.deepEqual(plan.rows[0].tasks.map(t => [t.kind, t.finger]), [["release", 2], ["barre", 1]]);
  for (const [i, finger] of [[2, 3], [3, 4]]) {
    assert.ok(plan.rows[i].tasks.some(t => t.kind === "release" && t.finger === finger));
  }
});

test("前一和弦最后手写的空弦必须重新按下，不能指示保持", () => {
  const plan = change(C, Am, [note(2, 1)], "pluck", [note(2, 0, 84)]);
  assert.equal(plan.rows[0].tasks[0].kind, "land");
});

test("横按两端仍在发声时不能松开中间弦，保留同品相邻弦则可行", () => {
  const endpoints = [note(6, 1, 0, 24), note(1, 1, 0, 24)];
  const tied = endpoints.map(n => ({ ...n, offsetTick: 72, tieToNext: true }));
  const pinned = change(F, Am, [...endpoints, note(5, 0, 12)], "pluck", tied);
  assert.equal(pinned.rows[0].tasks[0].kind, "conflict");
  const rolling = change(F, C, [endpoints[1], note(2, 1, 12)], "pluck", [tied[1]]);
  assert.equal(rolling.rows[0].tasks[0].kind, "hold");
});

test("大横按让出空弦，缩小横按时保留共用按弦点，整组横按只安排一次", () => {
  const plan = change(F, Am);
  assert.deepEqual(plan.rows[0].tasks.map(t => [t.kind, t.finger]), [["liftBarre", 1], ["release", 3]]);
  assert.equal(plan.rows[2].tasks[0].kind, "hold");
  const toF = change(C, F, [note(6, 1), note(1, 1), note(2, 1)]);
  assert.equal(toF.rows[0].tasks.length, 1);
  assert.equal(toF.rows[0].tasks[0].kind, "barre");
  assert.deepEqual(toF.rows[0].tasks[0].span, { finger: 1, fret: 1, fromString: 6, toString: 1 });
  const uncover = change(find("F#m"), find("F#m7"), [note(4, 2)]);
  assert.equal(uncover.rows[0].tasks[0].kind, "release");
  assert.equal(uncover.rows[0].tasks[0].finger, 4);
  assert.ok(!uncover.rows[0].tasks.some(t => t.kind === "barre"));
});

test("空弦同拨或仍在延响时不能提前横按，结束后才可建立横按", () => {
  for (const offset of [0, 12]) {
    const plan = change(C, F, [note(5, 0, 0, 24), note(6, 1, offset), note(2, 1, 24)]);
    const attack = plan.rows.find(row => row.offset === offset)!;
    assert.ok(attack.tasks.some(t => t.kind === "conflict" && t.blockedBy === 5));
    assert.ok(!attack.tasks.some(t => t.kind === "barre"));
    assert.equal(plan.rows.at(-1)!.tasks[0].kind, "barre");
  }
});

test("不把延音起点重复安排成拨弦，也不把正在按延音的手指调走", () => {
  const plan = change(C, Am, [note(5, 3, 0, 24), note(3, 2, 12), note(3, 2, 24)], "pluck",
    [{ ...note(5, 3, 72, 24), tieToNext: true }]);
  assert.equal(plan.sustained[0].string, 5);
  assert.deepEqual(plan.rows.map(row => row.offset), [12, 24]);
  assert.deepEqual(plan.rows.map(row => row.tasks[0].kind), ["conflict", "land"]);
});

test("未标或矛盾的指号不给出确定落指，独立的已知按弦点仍可指引", () => {
  for (const fingers of [[0,0,2,0,1,0], [0,0,2,1,1,0]]) {
    const plan = change(C, { ...Am, fingers }, [note(3, 2), note(4, 2, 12)]);
    assert.equal(plan.rows[0].tasks[0].kind, "unmarked");
    assert.equal(plan.rows[0].tasks[0].finger, 0);
    assert.equal(plan.rows[1].tasks[0].kind, "hold");
  }
});
