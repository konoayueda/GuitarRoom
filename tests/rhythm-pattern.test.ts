import assert from "node:assert/strict";
import { test } from "node:test";
import { arrangementSchema, barTicks, buildPlayback, buildPlaybackAttacks } from "../lib/arrangement";
import { CHORDS } from "../lib/chords";
import {
  RHYTHM_STORAGE_KEY, blankPattern, deletePattern, patternMusic, readPatterns,
  rhythmGrids, rhythmPresets, savePattern, type RhythmPattern, type RhythmStep,
} from "../lib/rhythm-pattern";

const [C, Am, G, D] = CHORDS;
const mixed: RhythmPattern = {
  ...blankPattern("4/4"),
  steps: [
    { action: "down", strings: [3, 5, 4], accent: true },
    { action: "hold" }, { action: "skip" }, { action: "mute", accent: true },
    { action: "bass" }, { action: "pluck", strings: [3, 1, 2] },
    { action: "up" }, { action: "skip" },
  ],
};

test("三个拍号的预设覆盖对应网格，所有内置和弦均生成恰好一小节且可播放", () => {
  const ids = new Set<string>();
  for (const meter of ["4/4", "3/4", "6/8"] as const) {
    const presets = rhythmPresets(meter);
    assert.ok(presets.length >= 7);
    assert.deepEqual(new Set(presets.map(p => p.stepTicks)),
      new Set(rhythmGrids(meter).map(o => Number(o.value))));
    assert.deepEqual(new Set(presets.flatMap(p => p.steps.map(s => s.action))),
      new Set(["down", "up", "mute", "skip", "hold", "bass", "pluck"]));
    for (const preset of presets) {
      assert.ok(!ids.has(preset.id));
      ids.add(preset.id);
      for (const chord of CHORDS) {
        const { music, errors } = patternMusic(preset, chord, 90);
        assert.deepEqual(errors, []);
        assert.equal(music.meter, meter);
        assert.equal(music.bpm, 90);
        assert.ok(arrangementSchema.safeParse(music).success);
        const plan = buildPlayback(music);
        assert.equal(plan.bars.length, 1);
        assert.equal(plan.totalTicks, barTicks(meter));
        assert.equal(plan.events.length, preset.steps.length);
        assert.ok(buildPlaybackAttacks(plan, music, 0).length > 0);
      }
    }
  }
});

test("长名称保留在节奏库中，临时小节仍满足谱面限制", () => {
  const pattern = { ...mixed, name: "切音".repeat(20) };
  const { music, errors } = patternMusic(pattern, Am, 75);
  assert.deepEqual(errors, []);
  assert.ok(arrangementSchema.safeParse(music).success);
  assert.equal(pattern.name.length, 40);
});

test("同小节混合扫弦、同拨与切音，空挥无新音，延续写入时值，切音同时截断每根弦", () => {
  const { music, accents, muted, errors } = patternMusic(mixed, C, 72);
  assert.deepEqual(errors, []);
  assert.deepEqual(accents, [0, 36]);
  assert.deepEqual(muted, [36]);
  const plan = buildPlayback(music);
  const attacks = buildPlaybackAttacks(plan, music, 0);
  const at = (tick: number) => attacks.filter(n => n.startTick === tick);
  assert.deepEqual([...new Set(attacks.map(n => n.startTick))], [0, 48, 60, 72]);
  assert.deepEqual(at(0).map(n => [6 - n.stringIndex, n.delaySeconds]), [[5, 0], [4, 0.016], [3, 0.032]]);
  assert.ok(at(0).every(n => n.durationTicks === 24 && n.gateTicks === 36));
  assert.equal(at(48)[0].gateTicks, 24);
  assert.equal(at(60).length, 3);
  assert.ok(at(60).every(n => n.delaySeconds === 0 && n.gateTicks === 12));
  assert.equal(at(72).length, 5);
  assert.equal(at(72).at(-1)!.delaySeconds, 0);
  assert.ok(at(72).every(n => n.durationTicks === 12 && n.gateTicks === 24));
});

test("自动低音随指型变化，变调夹只影响实音，指定不可用弦按格提示", () => {
  const bass: RhythmPattern = { ...blankPattern("4/4", 24),
    steps: [{ action: "bass" }, { action: "hold" }, { action: "skip" }, { action: "hold" }] };
  for (const [chord, string] of [[C, 5], [Am, 5], [D, 4], [G, 6]] as const) {
    const { music, errors } = patternMusic(bass, chord, 90);
    assert.deepEqual(errors, []);
    const plan = buildPlayback(music);
    const [note] = buildPlaybackAttacks(plan, music);
    const [capo] = buildPlaybackAttacks(plan, music, 3);
    assert.equal(note.stringIndex, 6 - string);
    assert.equal(note.fret, chord.frets[6 - string]);
    assert.equal(capo.fret, note.fret);
    assert.equal(capo.midi, note.midi + 3);
  }
  const result = patternMusic(mixed, D, 90);
  assert.match(result.errors[0], /第 1 格.*5 弦.*D/);
  assert.ok(arrangementSchema.safeParse(result.music).success);
});

test("空挥、矛盾动作、不完整节拍与越界弦号不产生错误音序", () => {
  const check = (p: RhythmPattern) => {
    const { music, errors } = patternMusic(p, C, 72);
    assert.ok(errors.length);
    assert.equal(buildPlayback(music).totalTicks, 0);
  };
  check(blankPattern("4/4"));
  check({ ...mixed, stepTicks: 8 });
  check({ ...mixed, steps: mixed.steps.slice(0, 7) });
  const badSteps: RhythmStep[] = [
    { action: "hold" }, { action: "skip", accent: true }, { action: "mute", strings: [2] },
    { action: "pluck" }, { action: "pluck", strings: [1, 2, 3, 4, 5] },
    { action: "up", strings: [0] }, { action: "down", strings: [7] },
    { action: "down", strings: [6, 6] }, { action: "bass", strings: [4] },
  ];
  for (const step of badSteps) check({ ...mixed, steps: [step, ...mixed.steps.slice(1)] });
  assert.ok(patternMusic(mixed, C, 0).errors.length);
  assert.ok(patternMusic(mixed, { ...C, frets: [-1,-1,-1,-1,-1,-1] }, 72).errors.length);
  assert.throws(() => blankPattern("6/8", 8));
});

function store(initial: string | null = null) {
  let data = initial;
  return {
    getItem(key: string) { assert.equal(key, RHYTHM_STORAGE_KEY); return data; },
    setItem(key: string, next: string) { assert.equal(key, RHYTHM_STORAGE_KEY); data = next; },
  };
}

test("自编时重复格独立，保存不污染预设，刷新、更新、删除与另存保留各自数据", () => {
  const preset = rhythmPresets("4/4")[1];
  preset.steps[3].strings![0] = 4;
  assert.notEqual(preset.steps[7].strings![0], 4);
  assert.notEqual(rhythmPresets("4/4")[1].steps[3].strings![0], 4);
  const db = store();
  const saved = savePattern(db, { ...preset, name: "  我的练习 " });
  assert.notEqual(saved.id, preset.id);
  assert.equal(saved.name, "我的练习");
  preset.steps[3].strings![0] = 5;
  assert.equal(saved.steps[3].strings![0], 4);
  assert.throws(() => savePattern(db, saved), /同名/);
  const other = savePattern(db, { ...rhythmPresets("6/8")[0], name: saved.name });
  const updated = savePattern(db, { ...saved, name: "改名", steps: mixed.steps }, saved.id);
  assert.equal(updated.id, saved.id);
  assert.deepEqual(readPatterns(db), [updated, other]);
  deletePattern(db, saved.id);
  assert.throws(() => savePattern(db, saved, saved.id), /不存在/);
  assert.throws(() => deletePattern(db, preset.id), /找不到/);
  assert.deepEqual(readPatterns(db), [other]);
});

test("受损记录、无权访问与写满时显式失败，既有记录不被覆盖", () => {
  for (const raw of ["{", "{}", "[null]", JSON.stringify([mixed])]) {
    const db = store(raw);
    assert.throws(() => readPatterns(db), /原数据/);
    assert.throws(() => savePattern(db, mixed));
    assert.equal(db.getItem(RHYTHM_STORAGE_KEY), raw);
  }
  const denied = () => { throw new Error("blocked"); };
  assert.throws(() => readPatterns({ getItem: denied }), /读取/);
  const db = store();
  const saved = savePattern(db, mixed);
  assert.throws(() => deletePattern({ ...db, setItem: denied }, saved.id), /存储空间/);
  assert.throws(() => savePattern(db, { ...mixed, name: "空".repeat(41) }), /40/);
  assert.deepEqual(readPatterns(db), [saved]);
});
