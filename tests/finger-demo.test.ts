import assert from "node:assert/strict";
import { test } from "node:test";
import { CHORDS, type Chord } from "../lib/chords";
import { demoPose, fretY, makeFingerDemo, stringX } from "../lib/finger-demo";

const [C, Am, G] = CHORDS;
const byName = (name: string) => CHORDS.find(c => c.name === name)!;

test("C → Am 固定食指与中指，无名指抬起经过中途位置后落到 3 弦 2 品", () => {
  const { tracks, rows } = makeFingerDemo(C, Am);
  assert.deepEqual(tracks.map(t => [t.finger, t.action]), [[1, "hold"], [2, "hold"], [3, "move"]]);
  for (const t of tracks.slice(0, 2)) {
    assert.deepEqual(demoPose(rows, t, 0), demoPose(rows, t, 0.55));
    assert.deepEqual(demoPose(rows, t, 0), demoPose(rows, t, 1));
  }
  const [start, mid, end] = [0, 0.55, 1].map(at => demoPose(rows, tracks[2], at));
  assert.deepEqual([start.x1, start.y], [stringX(5), fretY(2)]);
  assert.deepEqual([end.x1, end.y], [stringX(3), fretY(1)]);
  assert.ok(mid.x1 > start.x1 && mid.x1 < end.x1 && mid.radius < end.radius);
});

test("松指、落指分别在起点和终点可见，分步演示顺序不倒退", () => {
  for (const [from, to] of [[C, G], [G, C]]) {
    const { tracks, stages, rows } = makeFingerDemo(from, to);
    const little = tracks.find(t => t.finger === 4)!;
    const visibility = [0, 1].map(t => demoPose(rows, little, t).strength);
    assert.deepEqual(visibility, from === C ? [0, 1] : [1, 0]);
    assert.equal(stages[0].at, 0);
    assert.equal(stages.at(-1)?.at, 1);
    assert.ok(stages.every(({ at }, i) => !i || at > stages[i-1].at));
  }
});

test("部分横按的保留位置全程有接触，解除遮挡不移动已有横按", () => {
  const { tracks, rows } = makeFingerDemo(byName("F"), byName("Fmaj7"));
  const index = tracks.find(t => t.finger === 1)!;
  assert.equal(index.action, "adjust");
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const { x1, x2, y, anchorX } = demoPose(rows, index, t);
    assert.ok(x1 <= stringX(2) && x2 >= stringX(2));
    assert.equal(anchorX, stringX(2));
    assert.equal(y, fretY(0));
  }
  const exposed = makeFingerDemo(byName("F#m"), byName("F#m7"));
  assert.equal(exposed.tracks.find(t => t.finger === 1)?.action, "hold");
});

test("指号不全时只动可确认的手指，冲突指号不生成横按或推测路线", () => {
  const partial = makeFingerDemo(C, { ...Am, fingers: [0, 0, 2, 0, 1, 0] });
  assert.equal(partial.animated, false);
  assert.deepEqual(partial.tracks.map(t => t.finger), [1, 2]);
  assert.equal(partial.before[0].finger, 3);
  assert.equal(partial.after[0].finger, 0);
  const bad = makeFingerDemo(C, { ...Am, fingers: [0, 0, 1, 3, 1, 0] });
  assert.deepEqual(bad.tracks.map(t => [t.finger, t.action]), [[3, "move"]]);
  assert.equal(bad.after.length, 2);
  assert.ok(bad.after.every(m => !m.finger && m.bass === m.treble));
});

test("高把位与相距较远的自定按法保留真实品号，相同按法无需动作", () => {
  const high: Chord = { ...C, frets: [-1, 24, 23, 0, 22, 0] };
  const fixed = makeFingerDemo(high, high);
  assert.deepEqual(fixed.rows, [21, 22, 23, 24]);
  assert.equal(fixed.animated, false);
  const changed = makeFingerDemo(C, high);
  assert.deepEqual(changed.rows, [1, 2, 3, 22, 23, 24]);
  assert.equal(demoPose(changed.rows, changed.tracks[2], 1).y, fretY(5));
});
