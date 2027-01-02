import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { performanceKey, type PerformanceSummary } from "../lib/performance-history";
import { practiceLogKey, savePracticeLog } from "../lib/practice-log";
import {
  filterPractice, practiceByScore, practiceCsv, practiceDay, practiceSeries,
  practiceStreak, practiceTotals, readPracticeEvents, shiftDay, type PracticeEvent,
} from "../lib/practice-stats";
import { journalKey, saveRecord } from "../lib/training-journal";
import { storageFixture } from "./storage-fixture";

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

const midnight = new Date(2028, 2, 1).getTime();
const scores = [{ id: "a", title: "同名练习" }, { id: "b", title: "同名练习" }];
const oldScore: PerformanceSummary = {
  at: midnight - 1, label: "第 1 小节", bpm: 63.5, total: 92, rhythm: 92,
  pitch: null, onTime: 7, expected: 8, extra: 0, missed: 1,
};
const newScore = { ...oldScore, at: midnight, total: 0, rhythm: 0, ms: 3500, onTime: 0, missed: 8 };

function event(at: number, changes?: Partial<PracticeEvent>): PracticeEvent {
  return {
    at, id: String(at), day: practiceDay(at), scoreId: "a", title: scores[0].title,
    kind: "play", label: "整曲", ms: 1500, ...changes,
  };
}

test("跟练、滚谱、补记、两种专项和评分统一按结束时间排序，保留自评和实际速度", t => {
  const store = storage(t);
  const base = { id: "1", key: "k", at: midnight - 1, startBpm: 60, bpm: 67.5, loops: 3,
    ms: 3000, progressive: true, rating: "easy" as const };
  assert.ok(saveRecord("a", { ...base, from: "C", to: "Am", fromBar: 1, toBar: 2 }));
  assert.ok(saveRecord("b", { ...base, at: midnight + 1,
    rhythm: { name: "分解", chord: "Em", meter: "6/8", clickOnly: true } }));
  assert.ok(savePracticeLog("a", { kind: "play", id: "2", at: midnight + 2, ms: 1000,
    label: "前奏", bpm: 80, loops: 1 }));
  assert.ok(savePracticeLog("b", { kind: "scroll", id: "3", at: midnight - 2, ms: 2000, label: "第 3 页" }));
  assert.ok(savePracticeLog("a", { kind: "manual", id: "4", at: midnight + 3, ms: 60000,
    label: "爬格子", note: "无节拍器" }));
  store.setItem(performanceKey("a"), JSON.stringify([newScore]));
  const rows = readPracticeEvents(scores);
  assert.deepEqual(rows.map(row => row.kind), ["manual", "play", "rhythm", "assessment", "change", "scroll"]);
  assert.equal(rows[0].note, "无节拍器");
  assert.equal(rows[2].label, "分解 · 6/8 · Em · 仅节拍");
  assert.equal(rows[4].label, "C → Am · 第 1 → 2 小节");
  assert.equal(rows[4].rating, "easy");
  assert.equal(rows[4].startBpm, 60);
  assert.equal(rows[4].bpm, 67.5);
  assert.deepEqual(practiceTotals(rows), {
    count: 6, ms: 72500, days: 2, loops: 7, latestAt: midnight + 3,
    latestBpm: 80, latestScore: 0, bestScore: 0, assessed: 1,
  });
});

test("旧评分计次但不推测时长，新评分只计一次，清空评分不会遗留独立计时", t => {
  const store = storage(t);
  store.setItem(performanceKey("a"), JSON.stringify([newScore, oldScore]));
  const rows = readPracticeEvents(scores);
  assert.equal(rows[1].ms, 0);
  assert.deepEqual(rows[0].assessment, newScore);
  assert.deepEqual(practiceTotals(rows.reverse()), {
    count: 2, ms: 3500, days: 2, loops: 0, latestAt: midnight,
    latestBpm: 63.5, latestScore: 0, bestScore: 92, assessed: 2,
  });
  assert.equal(practiceStreak(rows, "2028-03-01"), 2);
  store.removeItem(performanceKey("a"));
  assert.deepEqual(readPracticeEvents(scores), []);
});

test("单曲存储损坏不影响其他曲谱或本曲剩余历史，读取不改写数据", t => {
  const store = storage(t);
  store.setItem(performanceKey("a"), "{");
  store.setItem(performanceKey("b"), JSON.stringify([oldScore]));
  store.setItem(practiceLogKey("b"), "null");
  assert.ok(savePracticeLog("a", { kind: "scroll", id: "1", at: midnight, ms: 5000, label: "第 1 页" }));
  const failed: string[] = [];
  const rows = readPracticeEvents(scores, id => failed.push(id));
  assert.deepEqual(rows.map(row => [row.scoreId, row.kind]), [["a", "scroll"], ["b", "assessment"]]);
  assert.deepEqual(failed, ["a", "b"]);
  assert.equal(store.getItem(performanceKey("a")), "{");
  assert.equal(store.getItem(practiceLogKey("b")), "null");
  failed.length = 0;
  store.setItem(performanceKey("a"), JSON.stringify([oldScore, null]));
  store.removeItem(practiceLogKey("b"));
  store.setItem(journalKey("b"), "[null]");
  assert.equal(readPracticeEvents(scores, id => failed.push(id)).length, 3);
  assert.deepEqual(failed, ["a", "b"]);
  assert.equal(store.getItem(journalKey("b")), "[null]");
  store.getItem = () => { throw new Error("storage unavailable"); };
  assert.deepEqual(readPracticeEvents(scores), []);
});

test("按本地结束日跨零点、闰月和跨年，日期筛选包含首尾，支持组合筛选", () => {
  assert.equal(practiceDay(midnight - 1), "2028-02-29");
  assert.equal(practiceDay(midnight), "2028-03-01");
  assert.equal(shiftDay("2028-03-01", -1), "2028-02-29");
  assert.equal(shiftDay("2027-12-31", 1), "2028-01-01");
  assert.equal(shiftDay("2028-03-11", 2), "2028-03-13");
  const rows = [event(midnight - 1), event(midnight), event(midnight, { scoreId: "b" }),
    event(midnight, { kind: "manual" }), event(new Date(2028, 2, 2).getTime())];
  assert.deepEqual(filterPractice(rows, {
    from: "2028-02-29", to: "2028-03-01", scoreId: "a", kind: "play",
  }), rows.slice(0, 2));
  assert.deepEqual(filterPractice(rows, { from: "2028-03-01", to: "2028-03-01" }), rows.slice(1, 4));
  assert.deepEqual(filterPractice(rows, { from: "2028-03-02", to: "2028-03-01" }), []);
  assert.deepEqual(filterPractice(rows, {}), rows);
});

test("连续天数不因今天尚未练习中断，同日多条不重复计天，未来记录不补缺口", () => {
  const rows = [event(new Date(2028, 1, 26).getTime()), event(midnight - 1),
    event(midnight), event(midnight + 1), event(new Date(2028, 2, 4).getTime())];
  assert.equal(practiceStreak(rows, "2028-03-01"), 2);
  assert.equal(practiceStreak(rows, "2028-03-02"), 2);
  assert.equal(practiceStreak(rows, "2028-03-03"), 0);
  assert.equal(practiceStreak(rows, "2028-03-04"), 1);
  assert.equal(practiceStreak([], "2028-03-01"), 0);
});

test("7 天和 30 天按日补零，忽略区间外记录，支持仅有评分次数的日期", () => {
  const rows = [event(midnight), event(midnight - 1, { kind: "assessment", assessment: oldScore, ms: 0 }),
    event(midnight + 1), event(new Date(2028, 2, 3).getTime()), event(new Date(2028, 1, 8).getTime())];
  const week = practiceSeries(rows, 7, "2028-03-02");
  assert.equal(week.length, 7);
  assert.equal(week[0].day, "2028-02-25");
  assert.deepEqual(week.slice(-3), [
    { day: "2028-02-29", count: 1, ms: 0 },
    { day: "2028-03-01", count: 2, ms: 3000 },
    { day: "2028-03-02", count: 0, ms: 0 },
  ]);
  const month = practiceSeries(rows, 30, "2028-03-02");
  assert.equal(month.length, 30);
  assert.equal(month[0].day, "2028-02-02");
  assert.equal(month.reduce((count, row) => count + row.count, 0), 4);
});

test("同名曲谱按 ID 分开，按时长和最近时间排序，缺失速度或成绩时保持留空", () => {
  const rows = [event(midnight, { bpm: 67.5 }), event(midnight + 2, { scoreId: "b" }),
    event(midnight + 1, { scoreId: "c", ms: 5000 }), event(midnight + 3, { scoreId: "c" })];
  const result = practiceByScore(rows);
  assert.deepEqual(result.map(row => row.scoreId), ["c", "b", "a"]);
  assert.equal(result[0].ms, 6500);
  assert.equal(result[0].days, 1);
  assert.equal(result[0].latestAt, midnight + 3);
  assert.equal(result[0].latestBpm, undefined);
  assert.equal(result[0].bestScore, undefined);
  assert.equal(result[2].latestBpm, 67.5);
  assert.deepEqual(practiceByScore([]), []);
});

test("中文 CSV 保留毫秒精度、旧成绩空时长和真实零分，转义引号、分隔符、换行和公式", () => {
  const csv = practiceCsv([
    event(midnight, { title: ' =SUM(1,2)', label: '乐句 "A"\r\nB', note: "\t@cmd", ms: 1001, rating: "hard" }),
    event(midnight - 1, { kind: "assessment", label: "＋123", assessment: oldScore, ms: 0, bpm: 63.5 }),
    event(midnight, { kind: "assessment", title: "\u200b-2", assessment: newScore, ms: 3500, bpm: 63.5 }),
  ]);
  assert.ok(csv.startsWith('\ufeff"结束日期"'));
  assert.ok(csv.includes(`"2028-03-01","00:00:00","' =SUM(1,2)","跟练","乐句 ""A""\r\nB",1.001,,,,"吃力"`));
  assert.ok(csv.includes(`"'\t@cmd"\r\n`));
  assert.ok(csv.includes(`"演奏评分","'＋123",,,63.5,,,92,92,,7,8,1,0,`));
  assert.ok(csv.includes(`"'\u200b-2","演奏评分","整曲",3.5,,63.5,,,0,0,,0,8,8,0,\r\n`));
});

test("手动补记只导出日期，不将排序用的时间误作练习结束时间", () => {
  const csv = practiceCsv([event(midnight, { kind: "manual", ms: 60000, label: "手动补记" })]);
  assert.ok(csv.includes('"2028-03-01",,"同名练习","手动补记","手动补记",60,'));
});
