import test from "node:test";
import assert from "node:assert/strict";
import { manualEntry, practiceDuration } from "../lib/practice-entry";
import { DEFAULT_GOAL, parseDailyGoal } from "../lib/practice-goal";
import { practiceLogSchema } from "../lib/practice-log";
import { practiceDay } from "../lib/practice-stats";

const now = new Date(2028, 2, 1, 0, 7).getTime();
const valid = { day: "2028-02-29", minutes: "12", bpm: "80", note: " 放松左手 " };
test("manual practice keeps the local day, trims notes and uses milliseconds", () => {
  const record = manualEntry(valid, "one", now);
  assert.equal(practiceDay(record.at), valid.day);
  assert.equal(record.ms, 720000);
  assert.equal(record.bpm, 80);
  assert.equal(record.note, "放松左手");
  assert.ok(practiceLogSchema.safeParse(record).success);
  assert.equal(manualEntry({ ...valid, day: practiceDay(now) }, "today", now).at, now);
});

test("edits preserve the original time on the same day, and allow clearing optional fields", () => {
  const previous = now - 3600000;
  const edited = manualEntry({ ...valid, minutes: "720", bpm: "", note: "  " }, "edit", now, previous);
  assert.equal(edited.at, previous);
  assert.equal(edited.note, undefined);
  assert.equal(edited.bpm, undefined);
  assert.equal(edited.ms, 720 * 60000);
  assert.equal(manualEntry({ ...valid, day: "2028-02-16" }, "edit", now, previous).at, new Date(2028, 1, 16, 12).getTime());
});

test("impossible days and malformed manual entries are rejected before storage", () => {
  for (const bad of [
    { day: "2028-03-02" }, { day: "2027-02-29" }, { day: "2028-13-11" }, { day: "" },
    { minutes: "0" }, { minutes: "1.5" }, { minutes: "721" }, { minutes: "1e1" },
    { bpm: "-1" }, { bpm: "301" }, { bpm: "NaN" }, { note: "字".repeat(121) },
  ]) assert.throws(() => manualEntry({ ...valid, ...bad }, "bad", now));
});

test("goal storage accepts only whole minutes in the published range", () => {
  assert.equal(DEFAULT_GOAL, 20);
  for (const raw of [null, "", "0", "-1", "20.5", "2e1", "241", "Infinity", "15 min"])
    assert.equal(parseDailyGoal(raw), undefined);
  for (const raw of ["1", "20", "240"]) assert.equal(parseDailyGoal(raw), Number(raw));
});

test("durations do not round up an unfinished target", () => {
  assert.equal(practiceDuration(0), "0 分钟");
  assert.equal(practiceDuration(99), "不到 1 秒");
  assert.equal(practiceDuration(59999), "59 秒");
  assert.equal(practiceDuration(1199999), "19 分 59 秒");
  assert.equal(practiceDuration(1200000), "20 分钟");
  assert.equal(practiceDuration(7260000), "2 小时 1 分");
});
