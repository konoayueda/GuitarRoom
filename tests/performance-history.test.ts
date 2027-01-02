import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  clearPerformances, readPerformances, savePerformance, readCalibration, saveCalibration,
} from "../lib/performance-history";
import { scorePerformance, type ScoreTarget } from "../lib/performance-score";
import { storageFixture } from "./storage-fixture";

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

const key = "xianjian:performance:v1:piece";
const target: ScoreTarget = { ms: 0, tick: 0, bar: 3, strings: [1], kind: "single", midi: 69 };
const result = scorePerformance([target], [{ ms: 12, hz: 440 }]);

test("调音和评分共用基准音，校准只保存 A4 与延迟，异常值退回默认", t => {
  const store = storage(t);
  const value = { a4: 442, latencyMs: 80, deviceId: "private", click: true };
  assert.ok(saveCalibration(value));
  const expected = { a4: 442, latencyMs: 80 };
  assert.deepEqual(readCalibration(), expected);
  assert.deepEqual(JSON.parse(store.getItem("xianjian:calibration:v1")!), expected);
  assert.equal(saveCalibration({ a4: 422, latencyMs: 0 }), false);
  store.setItem("xianjian:calibration:v1", '{"a4":440,"latencyMs":4000}');
  assert.deepEqual(readCalibration(), { a4: 440, latencyMs: 0 });
});

test("每次评分只写汇总字段，不保存输入样本、设备信息、逐音频率或匹配明细", t => {
  const store = storage(t);
  const full = { ...result, deviceId: "mic-test", samples: [0.01, 0.02], events: [{ ms: 12, hz: 440 }] };
  assert.equal(full.rows[0].hz, 440);
  assert.ok(savePerformance("piece", "第 3 小节", 67.5, full));
  const [summary] = readPerformances("piece");
  assert.ok(Number.isSafeInteger(summary.at));
  const expected = {
    at: summary.at, label: "第 3 小节", bpm: 67.5, total: 100, rhythm: 100, pitch: 100,
    onTime: 1, expected: 1, missed: 0, extra: 0,
  };
  assert.deepEqual(summary, expected);
  assert.deepEqual(JSON.parse(store.getItem(key)!), [expected]);
  assert.equal(store.length, 1);
});

test("静音与无目标不留下成绩，实际零分与只评节奏的记录正常保留", t => {
  const store = storage(t);
  assert.equal(savePerformance("piece", "静音", 80, scorePerformance([target], [])), false);
  assert.equal(savePerformance("piece", "无谱", 80, scorePerformance([], [{ ms: 0 }])), false);
  assert.equal(store.getItem(key), null);
  const missed = scorePerformance([target], [{ ms: 250, hz: 440 }]);
  const mute = scorePerformance([{ ms: 0, tick: 0, bar: 1, strings: [], kind: "mute" }], [{ ms: 0 }]);
  assert.ok(savePerformance("piece", "漏弹", 80, missed));
  assert.ok(savePerformance("piece", "切音", 80, mute));
  const summaries = readPerformances("piece");
  assert.deepEqual(summaries.map(r => [r.label, r.total, r.pitch, r.missed, r.extra]), [
    ["切音", 100, null, 0, 0], ["漏弹", 0, 0, 1, 1],
  ]);
});

test("同曲保留最近 50 次，清理当前曲不影响其他曲谱、训练记录和节奏型", t => {
  const store = storage(t);
  store.setItem("xianjian:training:v1:piece", "other history");
  store.setItem("xianjian:rhythm:v1", "patterns");
  assert.ok(savePerformance("other", "第二首", 60, result));
  for (let i = 1; i <= 53; i++) assert.ok(savePerformance("piece", String(i), 72, result));
  assert.deepEqual(readPerformances("piece").map(r => r.label),
    Array.from({ length: 50 }, (_, i) => String(53 - i)));
  assert.equal(JSON.parse(store.getItem(key)!).length, 50);
  assert.ok(clearPerformances("piece"));
  assert.deepEqual(readPerformances("piece"), []);
  assert.equal(store.getItem(key), null);
  assert.equal(readPerformances("other")[0].label, "第二首");
  assert.equal(store.getItem("xianjian:training:v1:piece"), "other history");
  assert.equal(store.getItem("xianjian:rhythm:v1"), "patterns");
});

test("只读时过滤损坏条目并报告，保存时保留完整原数据供用户清理", t => {
  const store = storage(t);
  assert.ok(savePerformance("piece", "旧记录", 80, result));
  const [valid] = readPerformances("piece");
  const changes = [
    { at: -1 }, { label: "音".repeat(129) }, { bpm: 0 }, { bpm: 241 }, { total: 101 },
    { pitch: -1 }, { rhythm: 70.5 }, { onTime: "1" }, { expected: 0 }, { missed: -1 }, { extra: 0.5 },
  ];
  const raw = JSON.stringify([null, ...changes.map(change => ({ ...valid, ...change })),
    { ...valid, rows: result.rows, samples: [0.1] }]);
  store.setItem(key, raw);
  const warnings: string[] = [];
  assert.deepEqual(readPerformances("piece", id => warnings.push(id)), [valid]);
  assert.deepEqual(warnings, ["piece"]);
  assert.equal(savePerformance("piece", "坏成绩", 70, { ...result, total: 101 }), false);
  assert.equal(savePerformance("piece", "新成绩", 90, result), false);
  assert.equal(store.getItem(key), raw);
  store.setItem(key, JSON.stringify([valid]));
  assert.ok(savePerformance("piece", "新成绩", 90, result, 9500));
  const saved = JSON.parse(store.getItem(key)!);
  assert.equal(saved.length, 2);
  assert.equal(saved[0].ms, 9500);
  assert.deepEqual(saved[1], valid);
});

test("损坏 JSON 和非列表格式禁止覆盖，用户主动清理后可重新记录", t => {
  const store = storage(t);
  for (const raw of ["{", "null", "{}", "10"]) {
    store.setItem(key, raw);
    assert.throws(() => readPerformances("piece"));
    assert.equal(savePerformance("piece", "新成绩", 80, result), false);
    assert.equal(store.getItem(key), raw);
  }
  assert.ok(clearPerformances("piece"));
  assert.ok(savePerformance("piece", "重建", 80, result));
});

test("浏览器读写与清理权限各自失败时，不能把已有记录当作空列表覆盖", t => {
  const store = storage(t);
  assert.ok(savePerformance("piece", "旧成绩", 80, result));
  const read = store.getItem;
  const original = read(key);
  const deny = () => { throw new Error("Storage disabled"); };
  store.getItem = deny;
  assert.throws(() => readPerformances("piece"));
  assert.equal(savePerformance("piece", "读失败", 80, result), false);
  assert.equal(read(key), original);
  store.getItem = read;
  store.setItem = deny;
  assert.equal(savePerformance("piece", "写失败", 80, result), false);
  store.removeItem = deny;
  assert.equal(clearPerformances("piece"), false);
  assert.equal(read(key), original);
});
