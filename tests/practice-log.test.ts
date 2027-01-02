import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  clearPracticeLog, deletePracticeLog, playbackLog, PRACTICE_LOG_LIMIT, practiceLogKey,
  practiceLogSchema, readPracticeLog, savePracticeLog, scrollTimer, type PracticeLog,
} from "../lib/practice-log";
import { clearPerformances, readPerformances, savePerformance } from "../lib/performance-history";
import { scorePerformance } from "../lib/performance-score";
import { storageFixture } from "./storage-fixture";
import { practiceStores } from "../lib/practice-storage";
import { journalKey } from "../lib/training-journal";

function storage(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const store = storageFixture();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  return store;
}

const manual: PracticeLog = {
  id: "first", at: 100, kind: "manual", label: "排练", ms: 60000, note: "先练副歌", bpm: 90,
};

test("管理记录按曲谱和类别隔离，拒绝清空预览后新增的记录", t => {
  const store = storage(t);
  savePracticeLog("one", manual);
  savePracticeLog("two", manual);
  store.setItem(journalKey("one"), "{");
  const [logs, training] = practiceStores("one");
  assert.equal(training.damaged, true);
  assert.equal(logs.count, 1);
  savePracticeLog("one", { ...manual, id: "next" });
  assert.throws(() => logs.remove!(), /已变更/);
  assert.equal(readPracticeLog("one").length, 2);
  practiceStores("one")[0].remove!();
  assert.equal(readPracticeLog("one").length, 0);
  assert.equal(readPracticeLog("two").length, 1);
  assert.equal(store.getItem(journalKey("one")), "{");
  training.remove!();
  assert.equal(store.getItem(journalKey("one")), null);
});

test("跟练忽略误触，保留完整的短小节、实际倍速和完成遍数", () => {
  const partial = { bpm: 67.5, completedLoops: 0, elapsedMs: 999 };
  assert.equal(playbackLog("整曲", partial), undefined);
  const short = playbackLog("第 2 小节", { ...partial, completedLoops: 1 })!;
  assert.deepEqual(short, {
    id: short.id, at: short.at, kind: "play", label: "第 2 小节", ms: 999, bpm: 67.5, loops: 1,
  });
  const long = playbackLog("整曲", { ...partial, elapsedMs: 1540 })!;
  assert.equal(long.ms, 1540);
  assert.equal(long.loops, 0);
  assert.notEqual(short.id, long.id);
});

test("滚谱仅累计推进帧，切后台或重复停止不多算，暂停后可重新计时", () => {
  const timer = scrollTimer();
  assert.equal(timer.finish("倒计时取消"), undefined);
  timer.advance(30000);
  timer.advance(-100);
  assert.equal(timer.finish("触控误点"), undefined);
  for (let i = 0; i < 60; i++) timer.advance(1000 / 60);
  timer.advance(30000);
  const row = timer.finish("原谱自动滚动")!;
  assert.equal(row.kind, "scroll");
  assert.equal(row.ms, 1080);
  assert.equal(timer.finish("页面关闭"), undefined);
  for (let i = 0; i < 13; i++) timer.advance(80);
  assert.equal(timer.finish("编排自动滚动")?.ms, 1040);
});

test("按曲谱独立写入、补录、编辑、删除，始终按结束时间倒序排列", t => {
  storage(t);
  const later = { ...manual, id: "other", at: 200 };
  assert.ok(savePracticeLog("a", later));
  assert.ok(savePracticeLog("a", manual));
  assert.ok(savePracticeLog("b", manual));
  assert.deepEqual(readPracticeLog("a"), [later, manual]);
  const edited = { ...manual, at: 300, note: "整首已可以跟上" };
  assert.ok(savePracticeLog("a", edited));
  assert.deepEqual(readPracticeLog("a"), [edited, later]);
  assert.equal(deletePracticeLog("a", "missing"), false);
  assert.ok(deletePracticeLog("a", later.id));
  assert.deepEqual(readPracticeLog("a"), [edited]);
  assert.ok(clearPracticeLog("a"));
  assert.deepEqual(readPracticeLog("a"), []);
  assert.deepEqual(readPracticeLog("b"), [manual]);
});

test("满额按时间淘汰最旧项，补录若无法保留要返回失败", t => {
  const store = storage(t);
  const entries = Array.from({ length: PRACTICE_LOG_LIMIT }, (_, i) =>
    ({ ...manual, at: 1000 + i, id: String(i) }));
  store.setItem(practiceLogKey("a"), JSON.stringify(entries));
  assert.equal(savePracticeLog("a", manual), false);
  assert.ok(savePracticeLog("a", { ...manual, at: 9999 }));
  const rows = readPracticeLog("a");
  assert.equal(rows.length, PRACTICE_LOG_LIMIT);
  assert.equal(rows[0].id, manual.id);
  assert.equal(rows.at(-1)?.id, "1");
});

test("补录限制 1–720 分钟，拒绝非法值、额外字段或超长文本", () => {
  assert.ok(practiceLogSchema.safeParse({ ...manual, ms: 720 * 60000, note: "啊".repeat(120) }).success);
  for (const value of [
    { at: -1 }, { at: 8.64e15 + 1 }, { id: "" }, { kind: "recording" },
    { ms: 59999 }, { ms: 720 * 60000 + 1 }, { bpm: 0 }, { loops: -1 },
    { label: "   " }, { note: "啊".repeat(121) }, { samples: [1, 2, 3] },
  ]) assert.equal(practiceLogSchema.safeParse({ ...manual, ...value }).success, false);
});

test("损坏数据、权限受限和空间不足时保留原始记录并向调用者报告失败", t => {
  const store = storage(t);
  const key = practiceLogKey("a");
  for (const raw of ["{", "{}", "null", JSON.stringify([manual, manual]), JSON.stringify([null, manual])]) {
    store.setItem(key, raw);
    let failed = "";
    assert.deepEqual(readPracticeLog("a", id => { failed = id; }), []);
    assert.equal(failed, "a");
    assert.equal(savePracticeLog("a", manual), false);
    assert.equal(deletePracticeLog("a", manual.id), false);
    assert.equal(store.getItem(key), raw);
  }
  const valid = JSON.stringify([manual]);
  store.setItem(key, valid);
  const read = store.getItem;
  const denied = () => { throw new Error("denied"); };
  store.getItem = denied;
  assert.equal(savePracticeLog("a", manual), false);
  store.getItem = read;
  store.setItem = store.removeItem = denied;
  assert.equal(savePracticeLog("a", { ...manual, at: 200 }), false);
  assert.equal(deletePracticeLog("a", manual.id), false);
  assert.equal(clearPracticeLog("a"), false);
  assert.equal(read(key), valid);
});

test("有效评分仅在摘要计时，旧评分无时长，清理评分后不遗留重复计时", t => {
  storage(t);
  const result = scorePerformance([{ ms: 0, tick: 0, bar: 1, strings: [], kind: "mute" }], [{ ms: 0 }]);
  assert.ok(savePerformance("a", "旧记录", 75, result));
  assert.ok(savePerformance("a", "整曲", 75, result, 3200));
  assert.deepEqual(readPerformances("a").map(entry => entry.ms), [3200, undefined]);
  assert.equal(savePerformance("a", "不可用", 75, { ...result, total: null }, 3200), false);
  assert.deepEqual(readPracticeLog("a"), []);
  assert.ok(clearPerformances("a"));
  assert.deepEqual(readPerformances("a"), []);
});
