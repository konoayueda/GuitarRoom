import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPlayback, EMPTY_ARRANGEMENT, makeEvent, type ArrangementBar } from "../lib/arrangement";
import { CHORDS, type Chord } from "../lib/chords";
import {
  analyzeFingering, beatCountdown, buildChordTimeline, chordCue, chordGap, displayedCue,
  fingerGuide, guideForShapes, sameChordShape,
} from "../lib/chord-coach";

const [C, Am, G] = CHORDS;
const bar = (id: string, ...events: ArrangementBar["events"]) => ({ id, events });
const score = (...bars: ArrangementBar[]) => ({
  ...EMPTY_ARRANGEMENT, sections: [{ id: "s", label: "主歌", repeat: 1, bars }],
});

test("按谱上实际指法合并连续和弦，换把、换指及小节内换和弦仍各自定位", () => {
  const highC = CHORDS.find(c => c.name === "C" && c.frets[2] === 5)!;
  const changed = { ...C, fingers: [0, 4, 2, 0, 1, 0] };
  const arrangement = score(
    bar("a", makeEvent(C, 72), { ...makeEvent(C, 24), stroke: "up" }),
    bar("b", makeEvent(C, 24), makeEvent(changed, 24), makeEvent(highC, 48)),
  );
  const plan = buildPlayback(arrangement);
  const before = structuredClone(plan);
  const points = buildChordTimeline(plan);
  assert.deepEqual(points.map(p => [p.startTick, p.endTick]), [[0, 120], [120, 144], [144, 192]]);
  assert.equal(points[1].event, plan.events[3]);
  assert.deepEqual(points[2].chord, highC);
  assert.equal(sameChordShape(C, highC), false);
  assert.equal(sameChordShape(C, changed), false);
  assert.equal(chordCue(points, plan.totalTicks, 96, false).remainingTicks, 24);
  assert.equal(chordCue(points, plan.totalTicks, 120, false).current, points[1]);
  assert.deepEqual(plan, before);
});

test("所选小节的段落反复按实际遍次定位，最后一次只在循环时回到起点", () => {
  const arrangement = score(
    bar("a", makeEvent(G, 96)), bar("b", makeEvent(C, 96)),
    bar("c", makeEvent(Am, 96)), bar("d", makeEvent(G, 96)),
  );
  arrangement.sections[0].repeat = 2;
  const plan = buildPlayback(arrangement, { from: "b", to: "c" });
  const points = buildChordTimeline(plan);
  assert.deepEqual(points.map(p => [p.event.bar.number, p.event.bar.sectionPass]),
    [[2, 1], [3, 1], [2, 2], [3, 2]]);
  assert.deepEqual(chordCue(points, 384, 191, false), {
    current: points[1], next: points[2], remainingTicks: 1, wraps: false,
  });
  assert.equal(chordCue(points, 384, 383, false).next, undefined);
  assert.deepEqual(chordCue(points, 384, 383, true), {
    current: points[3], next: points[0], remainingTicks: 1, wraps: true,
  });
  assert.equal(chordCue(points, 384, 384, false).current, undefined);
  assert.equal(chordCue(points, 384, 384, true).current, points[0]);
});

test("首尾相同按法跨循环连接时，提前提示下一个真正变化的按法", () => {
  const plan = buildPlayback(score(bar("a", makeEvent(C, 24), makeEvent(Am, 48), makeEvent(C, 24))));
  const points = buildChordTimeline(plan);
  assert.equal(chordGap(chordCue(points, 96, 90, true), points[0], 96), false);
  assert.deepEqual(chordCue(points, 96, 90, true), {
    current: points[2], next: points[1], remainingTicks: 30, wraps: true,
  });
  assert.equal(chordCue(points, 96, 96, true).remainingTicks, 24);
  const onlyC = buildChordTimeline(buildPlayback(score(bar("b", makeEvent(C, 96)))));
  assert.equal(chordCue(onlyC, 96, 80, true).next, undefined);
});

test("连续小节的相同指型从点中的小节练起，整段仍只提示一次换指", () => {
  const plan = buildPlayback(score(
    bar("a", makeEvent(C, 96)), bar("b", makeEvent(C, 24), makeEvent(C, 72)),
    bar("c", makeEvent(Am, 96)),
  ));
  const points = buildChordTimeline(plan);
  const cue = displayedCue(chordCue(points, 288, 133, false), plan.events[1]);
  assert.equal(cue.current?.startTick, 96);
  assert.equal(cue.current?.event.bar.number, 2);
  assert.equal(cue.next?.startTick, 192);
  assert.equal(cue.remainingTicks, 59);
  assert.equal(points[0].startTick, 0);
});

test("起始空拍和循环衔接处的休止与连续按法分开处理", () => {
  const plan = buildPlayback(score(bar("a", makeEvent(null, 24), makeEvent(C, 24), makeEvent(Am, 48))));
  const points = buildChordTimeline(plan);
  assert.equal(chordGap(chordCue(points, 96, 48, true), points[0], 96), true);
  const joined = buildChordTimeline(buildPlayback(score(bar("b",
    makeEvent(C, 24), makeEvent(null, 12), makeEvent(Am, 36), makeEvent(C, 24)))));
  assert.equal(chordGap(chordCue(joined, 96, 72, true), joined[0], 96), true);
});

test("单音和休止不会沿用上一和弦，预告和弦按谱上进入位置计时", () => {
  const single = makeEvent(null, 24);
  single.notes = [{ offsetTick: 0, stringIndex: 2, fret: 5 }];
  const plan = buildPlayback(score(bar("a",
    makeEvent(null, 12), makeEvent(C, 24), single, makeEvent(C, 24), makeEvent(null, 12))));
  const points = buildChordTimeline(plan);
  assert.equal(points.length, 2);
  assert.equal(chordCue(points, 96, 0, false).remainingTicks, 12);
  assert.deepEqual(chordCue(points, 96, 36, true), {
    current: undefined, next: points[1], remainingTicks: 24, wraps: false,
  });
  assert.equal(chordCue(points, 96, 60, false).current, points[1]);
  assert.equal(chordCue(points, 96, 85, false).current, undefined);
  assert.equal(chordCue(points, 96, 85, true).remainingTicks, 23);
  const empty = buildChordTimeline(buildPlayback(score(bar("b", makeEvent(null, 96)))));
  assert.deepEqual(chordCue(empty, 96, 0, true), { wraps: false });
});

test("C 到 Am 保留食指和中指，无名指从 5 弦 3 品移动到 3 弦 2 品", () => {
  const steps = fingerGuide(C, Am);
  assert.deepEqual(steps.map(step => [step.action, step.finger]),
    [["hold", 1], ["hold", 2], ["move", 3]]);
  assert.deepEqual(steps[0].to, [{ string: 2, fret: 1 }]);
  assert.deepEqual(steps[1].to, [{ string: 4, fret: 2 }]);
  assert.deepEqual(steps[2].from, [{ string: 5, fret: 3 }]);
  assert.deepEqual(steps[2].to, [{ string: 3, fret: 2 }]);
  assert.equal(fingerGuide(C, G).find(s => s.finger === 4)?.action, "place");
  assert.equal(fingerGuide(G, C).find(s => s.finger === 4)?.action, "release");
});

test("横按只调整发生变化的接触点，缺少指号时不推断指法", () => {
  const F = CHORDS.find(c => c.name === "F")!;
  const Fmaj7 = CHORDS.find(c => c.name === "Fmaj7")!;
  const [hold, change] = fingerGuide(F, Fmaj7).filter(s => s.finger === 1);
  assert.equal(hold.action, "hold");
  assert.deepEqual(hold.from, [{ string: 2, fret: 1 }]);
  assert.equal(change.action, "compare");
  assert.deepEqual(change.from, [{ string: 6, fret: 1 }, { string: 1, fret: 1 }]);
  const custom: Chord = { ...Am, fingers: [0, 0, 2, 0, 1, 0] };
  const steps = fingerGuide(C, custom);
  assert.ok(steps.every(s => s.action === "compare" && s.finger === 0));
  assert.deepEqual(steps[0].to, [{ string: 4, fret: 2 }, { string: 3, fret: 2 }, { string: 2, fret: 1 }]);
});

test("所有内置按法两两对照，每个按弦点只进入一组手指动作", () => {
  function positions(chord: Chord) {
    return chord.frets.flatMap((fret, i) =>
      fret > 0 ? [[chord.fingers[i], 6 - i, fret]] : []).sort();
  }
  for (const from of CHORDS) {
    for (const to of CHORDS) {
      const steps = fingerGuide(from, to);
      for (const side of ["from", "to"] as const) {
        const actual = steps.flatMap(step =>
          step[side].map(p => [step.finger, p.string, p.fret])).sort();
        assert.deepEqual(actual, positions(side === "from" ? from : to));
      }
    }
  }
});

const custom = (frets: number[], fingers: number[]): Chord => ({ name: "自定", frets, fingers });

test("横按仅识别同指同品，保留中间更高品的声音和指号", () => {
  for (const chord of CHORDS) {
    const shape = analyzeFingering(chord);
    assert.deepEqual(shape.fingers, chord.fingers);
    assert.equal(shape.unknown || shape.conflict, false);
  }
  const stacked = custom([1, 3, 3, 3, 1, 1], [1, 3, 3, 3, 1, 1]);
  assert.deepEqual(analyzeFingering(stacked).barres, [
    { finger: 1, fret: 1, fromString: 6, toString: 1 },
    { finger: 3, fret: 3, fromString: 5, toString: 3 },
  ]);
  // A higher sounding fret with no finger mark still allows the lower barré.
  const partial = analyzeFingering(custom([-1, 3, 4, 3, 0, 0], [0, 1, 0, 1, 0, 0]));
  assert.deepEqual(partial.barres, [{ finger: 1, fret: 3, fromString: 5, toString: 3 }]);
  assert.equal(partial.unknown, true);
  assert.equal(partial.conflict, false);
});

test("冲突指号只降级受影响的手指，不修改原始指法或猜测横按", () => {
  const invalid = [
    custom([3, 5, 4, 0, 2, 0], [1, 3, 1, 0, 2, 0]), // 同指跨品
    custom([3, 0, 3, 0, 2, 0], [1, 0, 1, 0, 2, 0]), // 跨空弦
    custom([3, 1, 3, 0, 2, 0], [1, 3, 1, 0, 2, 0]), // 跨更低品
    custom([3, 3, 3, 0, 2, 0], [1, 3, 1, 0, 2, 0]), // 横按内同品另标异指
    custom([3, 4, 3, 0, 2, 0], [1, 1, 1, 0, 2, 0]), // 同指不能遮盖自己
    custom([3, 0, 3, 0, 2, 0], [5, 0, -1, 0, 2, 0]), // 非法指号
  ];
  for (const chord of invalid) {
    const saved = structuredClone(chord);
    const shape = analyzeFingering(chord);
    assert.equal(shape.conflict, true);
    assert.deepEqual(shape.barres, []);
    assert.equal(shape.fingers[0], 0);
    assert.equal(shape.fingers[2], 0);
    assert.equal(shape.fingers[4], 2);
    const steps = guideForShapes(chord, C);
    assert.ok(steps.some(s => s.action === "compare" && !s.finger));
    assert.ok(!steps.some(s => s.finger === 1));
    assert.deepEqual(chord, saved);
  }
});

test("中间为静音弦或同品指号缺失时不假定横按，不把空弦标成手指", () => {
  for (const middle of [-1, 3]) {
    const analysis = analyzeFingering(custom([3, middle, 3, 0, 2, 0], [1, 0, 1, 4, 2, 0]));
    assert.deepEqual(analysis, {
      barres: [], fingers: [0, 0, 0, 0, 2, 0], unknown: true, conflict: false,
    });
  }
});

test("不完整指号保留可确认的动作，未标处不提示松指或落指", () => {
  const incomplete = { ...Am, fingers: [0, 0, 2, 0, 1, 0] };
  const steps = guideForShapes(C, incomplete);
  assert.deepEqual(steps.map(s => [s.finger, s.action]), [[1, "hold"], [2, "hold"], [0, "compare"]]);
  assert.deepEqual(steps[2].from, [{ string: 5, fret: 3 }]);
  assert.deepEqual(steps[2].to, [{ string: 3, fret: 2 }]);
  const back = guideForShapes(incomplete, C);
  assert.deepEqual(back[2], { ...steps[2], from: steps[2].to, to: steps[2].from });
  const noMarks = { ...Am, fingers: [0, 0, 0, 0, 0, 0] };
  assert.deepEqual(guideForShapes(C, noMarks), fingerGuide(C, noMarks));
});

test("同一弦品换指不能标成保持，新旧指号分别参与动作", () => {
  const alternate = { ...C, fingers: [0, 4, 2, 0, 1, 0] };
  const steps = guideForShapes(C, alternate);
  const onFifth = steps.filter(s => [...s.from, ...s.to].some(point => point.string === 5));
  assert.deepEqual(onFifth.map(s => [s.finger, s.action]), [[3, "release"], [4, "place"]]);
});

test("F 与 Fmaj7 来回切换时食指保持 2 弦 1 品，只调整横按范围", () => {
  const F = CHORDS.find(c => c.name === "F")!;
  const Fmaj7 = CHORDS.find(c => c.name === "Fmaj7")!;
  assert.deepEqual(analyzeFingering(F).barres, [{ finger: 1, fret: 1, fromString: 6, toString: 1 }]);
  assert.deepEqual(analyzeFingering(Fmaj7).barres, []);
  for (const expanding of [false, true]) {
    const steps = expanding ? guideForShapes(Fmaj7, F) : guideForShapes(F, Fmaj7);
    const index = steps.filter(s => s.finger === 1);
    assert.deepEqual(index.map(s => s.action), ["hold", "compare"]);
    assert.deepEqual(index[0].from, [{ string: 2, fret: 1 }]);
    assert.deepEqual(index[1][expanding ? "from" : "to"], []);
    assert.deepEqual(index[1][expanding ? "to" : "from"], [{ string: 6, fret: 1 }, { string: 1, fret: 1 }]);
  }
});

test("横按不变时，高品遮盖或露出无需额外抬起或补按食指", () => {
  for (const name of ["F#m", "Bm"]) {
    const minor = CHORDS.find(c => c.name === name)!;
    const seventh = CHORDS.find(c => c.name === name + "7")!;
    const toSeventh = guideForShapes(minor, seventh);
    const toMinor = guideForShapes(seventh, minor);
    assert.deepEqual(toSeventh.filter(s => s.action !== "hold").map(s => [s.finger, s.action]),
      [[4, "release"]]);
    assert.deepEqual(toMinor.filter(s => s.action !== "hold").map(s => [s.finger, s.action]),
      [[4, "place"]]);
  }
});

test("换指倒计时按拍号计算，细分拍不会提前显示零", () => {
  assert.equal(beatCountdown(48, "4/4"), "2 拍");
  assert.equal(beatCountdown(36, "3/4"), "1½ 拍");
  assert.equal(beatCountdown(18, "6/8"), "1½ 拍");
  assert.equal(beatCountdown(12, "6/8"), "1 拍");
  assert.equal(beatCountdown(8, "4/4"), "⅓ 拍");
  assert.equal(beatCountdown(3, "6/8"), "¼ 拍");
  assert.equal(beatCountdown(1, "4/4"), "<¼ 拍");
  assert.equal(beatCountdown(0, "4/4"), "0 拍");
});
