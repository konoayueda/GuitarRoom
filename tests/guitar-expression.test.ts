import assert from "node:assert/strict";
import test from "node:test";
import {
  arrangementSchema, buildPlayback, buildPlaybackAttacks, EMPTY_ARRANGEMENT, makeBar,
  normalizeArrangement, writtenNotes, type Arrangement, type ArrangementEvent,
} from "../lib/arrangement";
import { changeArrangementMeter } from "../lib/arrangement-meter";
import { CHORDS } from "../lib/chords";
import {
  putScoreNote, removeScoreNote, setOnsetDuration, setScoreExpression, toggleScoreTie,
} from "../lib/continuous-note-edit";
import { copyPassage, cursorAt, pastePassage } from "../lib/score-editing";
import { engraveScore } from "../lib/score-engraving";
import { appendTechniqueStudy } from "../lib/technique-study";

type Note = NonNullable<ArrangementEvent["notes"]>[number];
function note(offsetTick: number, fret: number, extra: Partial<Note> = {}): Note {
  return { offsetTick, fret, stringIndex: 5, durationTicks: 12, ...extra };
}
function score(...groups: Note[][]): Arrangement {
  const bars = groups.map(notes => {
    const bar = makeBar("4/4");
    bar.events[0].notes = notes;
    return bar;
  });
  return { ...EMPTY_ARRANGEMENT, sections: [{ id: "s", label: "主歌", repeat: 1, bars }] };
}
const attacks = (a: Arrangement) => buildPlaybackAttacks(buildPlayback(a), a, 2);

test("旧谱无新字段时可无损读写，音色和动作用严格枚举约束", () => {
  const a = score([note(0, 3)]);
  assert.deepEqual(normalizeArrangement(a), a);
  assert.equal(arrangementSchema.safeParse({ ...a, tone: "unknown" }).success, false);
  for (const tone of ["steel", "nylon", "clean"]) {
    assert.equal(normalizeArrangement({ ...a, tone }).tone, tone);
  }
  assert.equal(arrangementSchema.safeParse(score([note(0, 2, { technique: "other" as never })])).success, false);
});

test("同弦击勾与滑音跟随 Capo，连续变化使用上一音的实音", () => {
  const a = score([note(0, 0), note(12, 3), note(24, 1), note(36, 4)]);
  const hammer = setScoreExpression(a, cursorAt(a, 12)!, { technique: "hammer", accent: true });
  const pull = setScoreExpression(hammer, cursorAt(a, 24)!, { technique: "pull" });
  const slide = setScoreExpression(pull, cursorAt(a, 36)!, { technique: "slide" });
  assert.deepEqual(attacks(slide).map(n => [n.midi, n.fromMidi]), [[66, undefined],[69,66],[67,69],[70,67]]);
  assert.equal(attacks(slide)[1].accent, true);
  const off = setScoreExpression(slide, cursorAt(a, 12)!, { technique: null, accent: false });
  assert.equal(attacks(off)[1].fromMidi, undefined);
  assert.equal(attacks(off)[1].accent, undefined);
  assert.deepEqual(writtenNotes(a).map(n => n.technique), Array(4).fill(undefined));
});

test("错误方向、空弦滑音、隔拍和错弦都不能连奏", () => {
  const a = score([note(0, 0), note(12, 2), note(24, 1), note(48, 3), note(60, 5, { stringIndex: 3 })]);
  assert.throws(() => setScoreExpression(a, cursorAt(a, 12)!, { technique: "pull" }), /低于/);
  assert.throws(() => setScoreExpression(a, cursorAt(a, 12)!, { technique: "slide" }), /空弦/);
  assert.throws(() => setScoreExpression(a, cursorAt(a, 24)!, { technique: "hammer" }), /高于/);
  assert.throws(() => setScoreExpression(a, cursorAt(a, 48)!, { technique: "hammer" }), /同一根弦/);
  assert.throws(() => setScoreExpression(a, cursorAt(a, 60, 3)!, { technique: "hammer" }), /同一根弦/);
});

test("跨小节滑音遇到选段起点或段落跳转时退为普通拨弦", () => {
  const a = score([note(84, 3)], [note(0, 5, { technique: "slide" }), note(84, 7)]);
  const second = a.sections[0].bars.pop()!;
  a.sections.push({ id: "repeat", label: "反复", repeat: 2, bars: [second] });
  assert.ok(arrangementSchema.safeParse(a).success);
  assert.deepEqual(attacks(a).map(n => n.fromMidi), [undefined,69,undefined,undefined,undefined]);
  const range = buildPlayback(a, { from: second.id, to: second.id });
  assert.equal(buildPlaybackAttacks(range, a)[0].technique, undefined);
  assert.equal(writtenNotes(a)[1].technique, "slide");
});

test("改拍号不应把跨小节技巧隔开", () => {
  const a = score([note(60, 2)], [note(0, 4, { technique: "hammer" })]);
  a.meter = "3/4";
  for (const bar of a.sections[0].bars) bar.events[0].durationTicks = 72;
  assert.ok(arrangementSchema.safeParse(a).success);
  assert.equal(changeArrangementMeter(a, "4/4").ok, false);
  assert.equal(changeArrangementMeter(a, "6/8").ok, true);
});

test("移走、缩短或改写前音后只清理失效的技巧，并保留目标音和重音", () => {
  const a = score([note(0, 2), note(12, 4, { technique: "hammer", accent: true })]);
  const cursor = cursorAt(a, 0)!;
  for (const result of [removeScoreNote(a, cursor), putScoreNote(a, cursor, 6, 12), setOnsetDuration(a, cursor, 6)]) {
    const last = writtenNotes(result).at(-1)!;
    assert.equal(last.technique, undefined);
    assert.equal(last.fret, 4);
    assert.equal(last.accent, true);
  }
  assert.equal(writtenNotes(putScoreNote(a, cursor, 1, 12))[1].technique, "hammer");
});

test("切音止住所有弦，不能与同拍拨弦混排，也不能连接延音", () => {
  const a = score([note(0, 1, { sustainTicks: 48 }), note(0, 2, { stringIndex: 1, sustainTicks: 60 }),
    note(12, 0, { stringIndex: 2, technique: "mute", accent: true })]);
  assert.deepEqual(attacks(a).map(n => n.gateTicks), [12,12,12]);
  assert.throws(() => setScoreExpression(a, cursorAt(a, 0)!, { technique: "mute" }), /单独/);
  assert.throws(() => toggleScoreTie(a, cursorAt(a, 12, 2)!), /切音/);
  assert.throws(() => putScoreNote(a, cursorAt(a, 12, 3)!, 3, 12), /切音/);
  assert.equal(attacks(putScoreNote(a, cursorAt(a, 12, 2)!, 2, 12))[2].technique, undefined);
});

test("自然泛音用触弦品位显示，按空弦实际泛音高度播放，拒绝其它品位", () => {
  const a = score([5, 7, 12].map((f, i) => note(12 * i, f, { technique: "harmonic" })));
  assert.deepEqual(attacks(a).map(n => [n.fret,n.midi]), [[5,90],[7,85],[12,78]]);
  assert.equal(arrangementSchema.safeParse(score([note(0,4,{ technique: "harmonic" })])).success, false);
  assert.throws(() => toggleScoreTie(a, cursorAt(a, 0)!), /泛音/);
  assert.equal(attacks(putScoreNote(a, cursorAt(a, 0)!, 3, 12))[0].technique, undefined);
});

test("延音续段拒绝技巧与重音，延音后仍可连接下一次击弦", () => {
  const a = score([note(0, 1, { tieToNext: true }), note(12, 1), note(24, 3, { technique: "hammer" })]);
  assert.throws(() => setScoreExpression(a, cursorAt(a, 12)!, { accent: true }), /续音/);
  assert.deepEqual(attacks(a).map(n => [n.fromMidi,n.gateTicks]), [[undefined,24],[67,12]]);
});

test("复制粘贴、拆分排版和改时值保留技巧，续段不重复标记", () => {
  const a = score([note(0, 1), note(12, 3, { technique: "hammer", accent: true })], []);
  const passage = copyPassage(a, { start: 0, end: 24 });
  const pasted = pastePassage(a, 96, passage);
  const next = setOnsetDuration(pasted, cursorAt(pasted, 108)!, 30);
  assert.deepEqual(writtenNotes(next).map(n => n.technique), [undefined,"hammer",undefined,"hammer"]);
  const engraved = writtenNotes(engraveScore(next).arrangement);
  assert.equal(engraved.filter(n => n.technique || n.accent).length, 2);
  assert.equal(copyPassage(a, { start: 12, end: 24 }).notes[0].technique, undefined);
  assert.equal(copyPassage(a, { start: 6, end: 24 }).notes[0].technique, undefined);
});

test("切音与持续到下一拍的其他弦延音冲突时拒绝写入", () => {
  const a = score([note(0, 2, { tieToNext: true, durationTicks: 24 }),
    note(12, 0, { stringIndex: 2 }), note(24, 2)]);
  assert.throws(() => setScoreExpression(a, cursorAt(a, 12, 2)!, { technique: "mute" }), /中断/);
});

test("调整自动和弦中单根弦的技巧，保留其余弦位、按法和起音", () => {
  const a = score([]);
  const event = a.sections[0].bars[0].events[0];
  delete event.notes;
  event.chord = CHORDS[0];
  const changed = setScoreExpression(a, cursorAt(a, 0, 1)!, { technique: "palm" });
  assert.deepEqual(attacks(changed).map(n => n.midi), attacks(a).map(n => n.midi));
  assert.equal(attacks(changed).filter(n => n.technique).length, 1);
  assert.equal(event.notes, undefined);
});

test("四小节技巧练习适配三个拍号，追加后保留旧段落与音色", () => {
  for (const meter of ["3/4","4/4","6/8"] as const) {
    const a = appendTechniqueStudy({ ...EMPTY_ARRANGEMENT, meter, tone: "nylon" }, "page");
    const b = normalizeArrangement(appendTechniqueStudy(a, "page"));
    assert.equal(b.tone, "nylon");
    assert.deepEqual(b.sections[0], a.sections[0]);
    assert.equal(b.sections[1].bars.length, 4);
    assert.equal(new Set(attacks(a).map(n => n.technique).filter(Boolean)).size, 6);
  }
});
