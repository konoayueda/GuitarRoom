import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { buildPlayback, EMPTY_ARRANGEMENT, makeEvent } from "../lib/arrangement";
import { CHORDS } from "../lib/chords";
import { buildChordTimeline } from "../lib/chord-coach";
import { pairKey, type TrainingPair } from "../lib/training-analysis";
import {
  clearJournal, dailyTraining, dayStart, durationLabel, journalKey,
  makeRecord, parseRecords, readJournal, saveRecord, type RhythmInfo, type TrainingRecord,
} from "../lib/training-journal";
import { createTrainingClock } from "../lib/training-tempo";
import { storageFixture } from "./storage-fixture";

const today = new Date(2027, 0, 1).getTime();
const noon = new Date(2027, 0, 1, 12).getTime();
const points = buildChordTimeline(buildPlayback({
  ...EMPTY_ARRANGEMENT,
  sections: [{ id: "s", label: "主歌", repeat: 1, bars: CHORDS.slice(0, 5).map((c, i) =>
    ({ id: "b" + i, events: [makeEvent(c, 96)] })) }],
}));
const pairs: TrainingPair[] = [20, 65, 35, 56].map((score, i) => ({
  key: pairKey(points[i].chord, points[i + 1].chord),
  from: points[i], to: points[i + 1], wraps: false, score,
  stars: Math.ceil(score / 20), reasons: [], startBpm: 66, occurrences: 1,
}));
const info = { key: pairs[0].key, from: "C", to: "Am", fromBar: 1, toBar: 2 };
const rhythmInfo: RhythmInfo = {
  key: "rhythm:6/8:swing",
  rhythm: { name: "三连音流动", chord: "Am", meter: "6/8", clickOnly: true },
};

function record(id: string, change?: Partial<TrainingRecord>): TrainingRecord {
  return { ...info, id, at: noon, startBpm: 60, bpm: 60,
    ms: 2000, loops: 1, progressive: false, ...change };
}

function storage(t: TestContext) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const store = storageFixture();
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  return store;
}

test("预备阶段不记入训练，未完成的首遍仅计时，提速后完成一整遍才更新速度", () => {
  const clock = createTrainingClock(48, 96, {
    startBpm: 60, targetBpm: 90, stepBpm: 20, everyLoops: 2,
  });
  const at = (seconds: number) => makeRecord(info, 60, true, clock.stats(seconds), noon);
  assert.equal(at(-0.1), undefined);
  assert.equal(at(0), undefined);
  const partial = at(0.5)!;
  assert.deepEqual(partial, record(partial.id, { progressive: true, loops: 0, ms: 500 }));
  const faster = at(4.25)!;
  assert.deepEqual(faster, record(faster.id, { progressive: true, loops: 2, ms: 4250 }));
  const achieved = at(5.5)!;
  assert.equal(achieved.bpm, 80);
  assert.equal(achieved.loops, 3);
  assert.notEqual(faster.id, achieved.id);
  assert.equal(durationLabel(59999), "0:59");
  assert.equal(durationLabel(65000), "1:05");
});

test("读取时忽略损坏、重复或越界记录，合法记录按时间倒序返回", () => {
  for (const raw of [null, "", "{", "null", "{}", "42"]) assert.deepEqual(parseRecords(raw), []);
  const older = record("older", { at: today, bpm: 37.5 });
  const recent = record("recent", { rating: "hard" });
  const broken = [
    { id: "" }, { loops: 0.5 }, { ms: 0 }, { at: -1 }, { at: 9e15 },
    { fromBar: 0 }, { bpm: 241 }, { startBpm: 0 }, { key: "" },
    { rating: "invalid" }, { progressive: 1 },
  ].map((bad, i) => ({ ...record("bad" + i), ...bad }));
  const raw = JSON.stringify([null, older, recent, ...broken, "bad", older]);
  assert.deepEqual(parseRecords(raw), [recent, older]);
});

test("节奏和旧版换指记录在同一曲谱共存，重读和自评保留拍号、伴奏模式及完成速度", t => {
  const store = storage(t);
  const key = journalKey("mixed");
  const old = record("old", { at: today, rating: "steady" });
  store.setItem(key, JSON.stringify([old]));
  const clock = createTrainingClock(72, 90, {
    startBpm: 60, targetBpm: 90, stepBpm: 15, everyLoops: 1,
  });
  const rhythm = makeRecord(rhythmInfo, 60, true, clock.stats(5.5), noon)!;
  assert.deepEqual(rhythm, {
    ...rhythmInfo, id: rhythm.id, at: noon, startBpm: 60, bpm: 75,
    progressive: true, loops: 2, ms: 5500,
  });
  assert.ok(saveRecord("mixed", rhythm));
  assert.deepEqual(parseRecords(store.getItem(key)), [rhythm, old]);
  const edited = { ...rhythm, rating: "easy" as const };
  assert.ok(saveRecord("mixed", edited));
  assert.deepEqual(readJournal("mixed"), [edited, old]);
  assert.deepEqual(readJournal("different"), []);
});

test("节奏记录逐条校验，损坏的节奏字段不丢失同谱合法记录", () => {
  const backing = { ...rhythmInfo.rhythm, clickOnly: false };
  const valid = makeRecord({ ...rhythmInfo, rhythm: backing }, 80, false,
    createTrainingClock(72, 80).stats(3), noon)!;
  const invalid = [{ meter: "7/8" }, { name: "" }, { clickOnly: "true" }, { chord: null }]
    .map((change, i) => ({ ...valid, id: "bad" + i, rhythm: { ...backing, ...change } }));
  const old = record("old", { at: today });
  assert.deepEqual(parseRecords(JSON.stringify([...invalid, old, valid, valid])), [valid, old]);
});

test("即使记录键相同，节奏训练的遍数、速度和自评也不影响换指每日计划", () => {
  const yesterday = record("old", { at: today - 2, rating: "hard", bpm: 80 });
  const current = record("change", { at: today, loops: 2, bpm: 65 });
  const expected = dailyTraining(pairs, [current, yesterday], 96, noon);
  const rhythm = (at: number) => ({
    ...makeRecord({ ...rhythmInfo, key: info.key }, 90, false,
      createTrainingClock(72, 90).stats(30), at)!,
    rating: "easy",
  });
  const mixed = parseRecords(JSON.stringify([rhythm(noon), current, rhythm(today - 1), yesterday]));
  assert.equal(mixed.length, 4);
  assert.deepEqual(dailyTraining(pairs, mixed, 96, noon), expected);
});

test("相同换指在不同曲谱中各自保存，修改自评沿用记录 ID，清理单谱不影响其他数据", t => {
  const store = storage(t);
  store.setItem("unrelated", "keep");
  const first = record("first", { at: today });
  const last = record("last", { rating: "hard" });
  assert.ok(saveRecord("one", first));
  assert.ok(saveRecord("one", last));
  assert.ok(saveRecord("two", last));
  const edited = { ...last, rating: "steady" as const };
  assert.ok(saveRecord("one", edited));
  assert.deepEqual(readJournal("one"), [edited, first]);
  assert.deepEqual(readJournal("two"), [last]);
  clearJournal("one");
  assert.equal(store.getItem(journalKey("one")), null);
  assert.deepEqual(readJournal("one"), []);
  assert.deepEqual(readJournal("two"), [last]);
  assert.equal(store.getItem("unrelated"), "keep");
});

test("记录上限按训练时间保留最近 200 条，修改自评不增加条数或改变排序", t => {
  const store = storage(t);
  for (let i = 0; i < 203; i++)
    assert.ok(saveRecord("long", record(String(i), { at: today + i })));
  assert.ok(saveRecord("long", record("old", { at: today - 1 })));
  assert.ok(saveRecord("long", record("3", { at: today + 3, rating: "easy" })));
  const rows = readJournal("long");
  assert.equal(JSON.parse(store.getItem(journalKey("long"))!).length, 200);
  assert.equal(rows.length, 200);
  assert.equal(rows[0].id, "202");
  assert.equal(rows.at(-1)?.id, "3");
  assert.equal(rows.at(-1)?.rating, "easy");
});

test("浏览器拒绝存储时按谱暂存，恢复后合并写入，清理也会移除暂存", t => {
  const store = storage(t);
  const { getItem, setItem } = store;
  store.getItem = store.setItem = () => { throw new Error("storage unavailable"); };
  const first = record("a", { at: today });
  assert.equal(saveRecord("offline", first), false);
  assert.equal(saveRecord("other", record("other")), false);
  assert.deepEqual(readJournal("offline"), [first]);
  clearJournal("other");
  store.getItem = getItem;
  store.setItem = setItem;
  const last = record("b");
  assert.ok(saveRecord("offline", last));
  assert.deepEqual(parseRecords(getItem(journalKey("offline"))), [last, first]);
  assert.deepEqual(readJournal("other"), []);
});

test("损坏的训练记录可只读查看，写入保留原数据，修复后再合并本窗口暂存", t => {
  const store = storage(t);
  const id = "broken", key = journalKey(id), old = record("old", { at: today });
  for (const raw of ["{", "null", "{}", "", JSON.stringify([old, old]), JSON.stringify([old, null])]) {
    store.setItem(key, raw);
    assert.equal(saveRecord(id, record("recent")), false);
    assert.equal(store.getItem(key), raw);
    const warnings: string[] = [];
    const visible = readJournal(id, key => warnings.push(key));
    assert.equal(visible[0].id, "recent");
    assert.deepEqual(warnings, [id]);
    if (raw.startsWith("[")) assert.deepEqual(visible[1], old);
  }
  store.setItem(key, JSON.stringify([old]));
  assert.ok(saveRecord(id, record("last", { at: noon + 1 })));
  assert.deepEqual(parseRecords(store.getItem(key)).map(row => row.id), ["last", "recent", "old"]);
});

test("只读失败而写入可用时不覆盖旧记录，恢复后再合并", t => {
  const store = storage(t);
  const { getItem } = store;
  const score = "read-error";
  const first = record("first", { at: today }), last = record("last");
  assert.ok(saveRecord(score, first));
  store.getItem = () => { throw new Error("read failed"); };
  assert.equal(saveRecord(score, last), false);
  assert.deepEqual(parseRecords(getItem(journalKey(score))), [first]);
  store.getItem = getItem;
  assert.deepEqual(readJournal(score), [last, first]);
  const edited = { ...last, rating: "easy" as const };
  assert.ok(saveRecord(score, edited));
  assert.deepEqual(parseRecords(getItem(journalKey(score))), [edited, first]);
});

test("写入恢复后保留另一窗口对旧记录的改判，只合并本窗口待写的变更", t => {
  const store = storage(t);
  const { setItem } = store;
  const score = "write-error";
  const first = record("first", { at: today, rating: "hard" });
  assert.ok(saveRecord(score, first));
  store.setItem = () => { throw new Error("quota exceeded"); };
  const pending = record("pending", { at: today + 1 });
  assert.equal(saveRecord(score, pending), false);
  store.setItem = setItem;
  const fromOtherWindow = { ...first, rating: "easy" as const };
  setItem(journalKey(score), JSON.stringify([fromOtherWindow]));
  const last = record("last");
  assert.ok(saveRecord(score, last));
  assert.deepEqual(parseRecords(store.getItem(journalKey(score))), [last, pending, fromOtherWindow]);
});

test("本地零点重算进度，今日完成或重新自评不挤掉当日目标，未来记录不参与推荐", () => {
  assert.equal(dayStart(noon), today);
  assert.equal(dayStart(today - 1), new Date(2026, 11, 31).getTime());
  const hard = record("hard", { at: today - 1, rating: "hard", bpm: 80 });
  const easy = record("easy", { key: pairs[3].key, at: today - 1, rating: "easy" });
  const initial = dailyTraining(pairs, [hard, easy], 96, today);
  assert.deepEqual(initial.map(d => d.pair), pairs.slice(0, 3));
  assert.deepEqual(initial.map(d => d.goal), [6, 5, 3]);
  assert.equal(initial[0].done, 0);
  assert.equal(initial[0].reason, "上次吃力");
  assert.equal(initial[0].startBpm, 68);
  const history = [
    record("future", { at: noon + 1, loops: 50, rating: "hard" }),
    record("partial", { at: noon, loops: 0 }),
    record("graded", { at: today + 100, loops: 2, progressive: true, rating: "easy", bpm: 76 }),
    record("fixed", { at: today, loops: 4 }),
    hard, easy,
  ];
  const current = dailyTraining(pairs, history, 96, noon);
  assert.deepEqual(current.map(d => [d.pair.key, d.goal]), initial.map(d => [d.pair.key, d.goal]));
  assert.deepEqual(current.map(d => d.done), [6, 0, 0]);
  assert.equal(current[0].last?.id, "graded");
  assert.equal(current[0].startBpm, 81);
  const tomorrow = new Date(2027, 0, 2).getTime();
  const next = dailyTraining([pairs[0]], history.slice(1), 96, tomorrow)[0];
  assert.equal(next.done, 0);
  assert.equal(next.goal, 3);
  assert.equal(next.startBpm, 81);
});

test("吃力时降速，顺畅后提高 5 BPM，速度受原速和最低起速限制，间隔按本地日期计", () => {
  const recent = record("last", { at: today - 1, bpm: 80 });
  const recommend = (change: Partial<TrainingRecord>) =>
    dailyTraining([pairs[0]], [{ ...recent, ...change }], 96, noon)[0];
  assert.equal(recommend({ rating: "hard" }).startBpm, 68);
  assert.equal(recommend({ rating: "hard", bpm: 30 }).startBpm, 30);
  assert.equal(recommend({ rating: "steady" }).startBpm, 80);
  assert.equal(recommend({ rating: "easy" }).startBpm, 85);
  assert.equal(recommend({ rating: "easy", bpm: 94 }).startBpm, 96);
  assert.equal(recommend({ at: new Date(2026, 11, 29, 23).getTime() }).reason, "间隔 3 天");
});
