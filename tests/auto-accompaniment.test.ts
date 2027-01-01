import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EMPTY_ARRANGEMENT, arrangementSchema, barTicks, buildPlayback, buildPlaybackAttacks, type Arrangement,
} from "../lib/arrangement";
import { appendAccompaniment, parseProgression } from "../lib/auto-accompaniment";
import { CHORDS } from "../lib/chords";
import { blankPattern, patternMusic, rhythmPresets, type RhythmPattern } from "../lib/rhythm-pattern";

const [steady, folk, offbeat, mute, picking] = rhythmPresets("4/4");
const options = { bars: parseProgression("C | G | Am | F"), label: " 主歌 ", repeat: 2, pattern: folk };
const empty = EMPTY_ARRANGEMENT;
const generate = (pattern: RhythmPattern, text: string, music = empty) =>
  appendAccompaniment(music, { ...options, bars: parseProgression(text), repeat: 1, pattern });
const attacks = (music: Arrangement, capo = 0) => buildPlaybackAttacks(buildPlayback(music), music, capo);

test("按行解析和弦进行，保留小节内换和弦、转位、大小写和升降记号", () => {
  assert.deepEqual(parseProgression("c G Am F"), options.bars);
  assert.deepEqual(parseProgression(" | C G | Am F | \n ｜f♯m D/F♯｜B♭ Cm｜\r\nAM7,Am7、B7，Em"),
    [["C", "G"], ["Am", "F"], ["F#m", "D/F#"], ["Bb", "Cm"], ["AM7"], ["Am7"], ["B7"], ["Em"]]);
  assert.deepEqual(parseProgression(" | G7 C | "), [["G7", "C"]]);
});

test("缺失的和弦和空小节不能消失或套用默认和弦", () => {
  assert.throws(() => parseProgression(" \t"), /先输入/);
  assert.throws(() => parseProgression("C || G"), /第 2 小节为空/);
  assert.throws(() => parseProgression("C | ? D"), /第 2 小节缺少和弦/);
  assert.throws(() => parseProgression("C | " + "G ".repeat(19)), /18 格/);
  assert.throws(() => parseProgression("C".repeat(41)), /40/);
  assert.throws(() => generate(folk, "C D/F#"), /第 2 小节.*D\/F#/);
  assert.throws(() => generate(folk, "AM7"), /指定可弹/);
});

test("三个拍号的预设保留起音、弦序、扫向、延音和节奏训练的切音与重音", () => {
  for (const meter of ["4/4", "3/4", "6/8"] as const) {
    for (const pattern of rhythmPresets(meter)) {
      const result = arrangementSchema.parse(generate(pattern, "C"));
      const { music: expected, muted, accents } = patternMusic(pattern, CHORDS[0], empty.bpm);
      const played = (a: Arrangement) => attacks(a, 2).filter(n => n.technique !== "mute").map(n =>
        [n.startTick, n.stringIndex, n.fret, n.midi, n.delaySeconds, n.durationTicks, n.gateTicks]);
      assert.equal(result.meter, meter);
      assert.equal(result.pattern, expected.pattern);
      assert.equal(buildPlayback(result).totalTicks, barTicks(meter));
      assert.deepEqual(played(result), played(expected));
      const all = attacks(result, 2);
      assert.deepEqual(all.filter(n => n.technique === "mute").map(n => n.startTick), muted);
      assert.ok(all.every(n => !!n.accent === accents.includes(n.startTick)));
    }
  }
});

test("小节中换和弦及段落反复不重复切音，切音不绑定指型，音色沿用原谱", () => {
  const result = appendAccompaniment({ ...empty, tone: "nylon" }, {
    ...options, bars: [["C", "F"]], pattern: mute,
  });
  assert.equal(result.tone, "nylon");
  const notes = attacks(result, 4);
  const mutes = notes.filter(n => n.technique === "mute");
  assert.deepEqual(mutes.map(n => n.startTick), [24, 72, 120, 168]);
  assert.ok(mutes.every(n => !n.marker && !n.tieToNext && n.accent && !n.fret));
  for (const { startTick } of mutes) {
    assert.ok(notes.every(n => n.startTick >= startTick || n.startTick + n.gateTicks <= startTick));
  }
});

test("只有切音的自编节奏也能写入，无重音的格不会自动加重", () => {
  const pattern = blankPattern("4/4", 24);
  pattern.steps[0] = { action: "mute" };
  pattern.steps[2] = { action: "mute", accent: true };
  assert.deepEqual(attacks(generate(pattern, "C")).map(n => [n.startTick, n.technique, !!n.accent]),
    [[0, "mute", false], [48, "mute", true]]);
});

test("小节内换和弦不重启节奏，空挥仍为空挥，旧按法止音，扫向与变调夹生效", () => {
  const draft = generate(folk, "C G | Am F");
  const events = draft.sections[0].bars[0].events;
  assert.deepEqual(events.map(e => e.chord?.name), ["C", "C", "C", "C", "G", "G", "G", "G"]);
  assert.deepEqual(events[4].notes, []);
  assert.equal(events[5].stroke, "up");
  const notes = attacks(draft, 3);
  assert.deepEqual([...new Set(notes.map(n => n.startTick))],
    [0, 24, 36, 60, 72, 84, 96, 120, 132, 156, 168, 180]);
  assert.ok(notes.filter(n => n.startTick < 48).every(n => n.startTick + n.gateTicks <= 48));
  assert.equal(notes.find(n => n.startTick === 60 && !n.delaySeconds)?.midi, 64 + 3 + 3);
  assert.ok(notes.every(n => n.marker === "cross"));
});

test("仅校验各按法实际演奏的格，低音和同拨使用当前和弦", () => {
  const custom: RhythmPattern = {
    ...blankPattern("4/4", 24), name: "两组指弹",
    steps: [{ action: "bass" }, { action: "pluck", strings: [5, 1] },
      { action: "bass" }, { action: "pluck", strings: [4, 3, 2] }],
  };
  const notes = attacks(generate(custom, "C D |"));
  assert.deepEqual(notes.map(n => [n.startTick, 6 - n.stringIndex]),
    [[0, 5], [24, 5], [24, 1], [48, 4], [72, 4], [72, 3], [72, 2]]);
  assert.throws(() => generate(custom, "D C |"), /第 1 小节.*第 2 格.*5 弦/);
});

test("自定义按法覆盖同名内置按法且不与生成的谱面共享可变数据", () => {
  const chord = { name: "C", frets: [3, 3, 2, 0, 1, 0], fingers: [3, 4, 2, 0, 1, 0] };
  const next = appendAccompaniment(empty, { ...options, pattern: picking, shapes: new Map([["C", chord]]) });
  assert.equal(attacks(next)[0].stringIndex, 0);
  chord.frets[0] = -1;
  assert.equal(attacks(next)[0].fret, 3);
  assert.throws(() => appendAccompaniment(empty, {
    ...options, shapes: new Map([["C", { ...chord, frets: [-1, -1, -1, -1, -1, -1] }]]),
  }), /指定可弹/);
});

test("不能等分、换和弦后只空挥或延续时给出明确原因，相同和弦可跨分界延续", () => {
  assert.throws(() => generate(steady, "C F G |"), /无法等分/);
  assert.throws(() => generate(offbeat, "C G |"), /延续/);
  assert.doesNotThrow(() => generate(offbeat, "C C |"));
  const onlyFirst = blankPattern("4/4");
  onlyFirst.steps[0] = { action: "bass" };
  assert.throws(() => generate(onlyFirst, "C F |"), /只遇到空挥/);
});

test("追加保留原段落、模式、歌词与原速，新增段落可重复播放且所有标识唯一", () => {
  const original = generate(picking, "Em", { ...empty, bpm: 106, vocalKey: "C" });
  original.sections[0].bars[0].lyrics = [{ tick: 0, verse: 0, text: "原词" }];
  const snapshot = structuredClone(original);
  const next = appendAccompaniment(original, options);
  assert.deepEqual(original, snapshot);
  assert.deepEqual({ ...next, sections: next.sections.slice(0, 1) }, snapshot);
  assert.equal(next.sections[1].label, "主歌");
  assert.equal(buildPlayback(next).bars.length, 9);
  assert.equal(next.sections[1].bars[0].events[0].stroke, "down");
  assert.ok(arrangementSchema.safeParse(appendAccompaniment(next, options)).success);
  assert.throws(() => generate(rhythmPresets("6/8")[0], "C", original), /4\/4/);
});

test("名称、遍数和容量遵循写谱限制，未补齐的小节不会被自动改写", () => {
  assert.throws(() => appendAccompaniment(empty, { ...options, label: " " }), /名称/);
  assert.throws(() => appendAccompaniment(empty, { ...options, repeat: 9 }), /遍数/);
  assert.throws(() => parseProgression("C ".repeat(33)), /32/);
  const input = generate(steady, "C");
  const section = input.sections[0];
  assert.throws(() => generate(steady, "C", { ...input, sections: Array(16).fill(section) }), /16/);
  assert.throws(() => generate(steady, "C", {
    ...input, sections: Array(4).fill({ ...section, bars: Array(32).fill(section.bars[0]) }),
  }), /128/);
  section.bars[0].events.pop();
  assert.throws(() => generate(steady, "C", input), /补齐/);
  assert.equal(section.bars[0].events.length, 3);
});
