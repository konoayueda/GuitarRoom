import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import JSZip from "jszip";
import { BACKUP_MANIFEST, BACKUP_PRACTICE, parseBackup, planBackupRestore } from "../lib/backup";
import { describePracticeBackup, inspectPersonalBackup, restorePracticeBackup, type PracticeBackup } from "../lib/backup-browser";
import { buildVerifiedExport, prepareExport, type ExportScope } from "../lib/backup-export";
import { DEMOS, type Score, type ScoreLibrary } from "../lib/models";
import { performanceKey, readPerformances } from "../lib/performance-history";
import { DAILY_GOAL_KEY, readDailyGoal } from "../lib/practice-goal";
import { practiceLogKey, readPracticeLog } from "../lib/practice-log";
import { readPatterns, RHYTHM_STORAGE_KEY, rhythmPresets } from "../lib/rhythm-pattern";
import { journalKey, readJournal } from "../lib/training-journal";
import { storageFixture } from "./storage-fixture";

const first: Score = {
  ...DEMOS[0], id: "original", demoId: undefined,
  pages: [{ id: "page-a", fileId: "pdf", name: "谱.pdf", pdfPage: 1, rotation: 0, type: "application/pdf" }],
};
const second = { ...DEMOS[1], id: "another" };
const library: ScoreLibrary = { scores: [first, second], dismissedDemoIds: DEMOS.map(s => s.id) };
const read = async <T>(url: string) => structuredClone(url === "/api/scores" ? library : []) as T;
const bytes = new TextEncoder().encode("%PDF-1.7");
const original = async () => bytes;
const single: ExportScope = { kind: "personal", id: first.id, includePractice: true };

const record = { id: "entry", kind: "manual", at: 200, ms: 75000, label: "补记", note: "personal-practice" };
const drill = {
  id: "drill", key: "p", at: 200, from: "Am", to: "C", fromBar: 1, toBar: 2, rating: "hard",
  startBpm: 64, bpm: 70, loops: 2, ms: 5000, progressive: true,
};
const result = {
  at: 300, label: "整曲", total: 92, bpm: 66, rhythm: 92, pitch: null,
  onTime: 10, expected: 11, missed: 1, extra: 0,
};
const pattern = { ...rhythmPresets("4/4")[0], id: "user:private", name: "personal-pattern" };

function fixture(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const storage = storageFixture();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  storage.setItem(practiceLogKey(first.id), JSON.stringify([record]));
  storage.setItem(journalKey(first.id), JSON.stringify([drill]));
  storage.setItem(performanceKey(first.id), JSON.stringify([{ ...result, at: 350, ms: 25000 }, result]));
  storage.setItem(practiceLogKey(second.id), JSON.stringify([{ ...record, note: "second-only" }]));
  storage.setItem(RHYTHM_STORAGE_KEY, JSON.stringify([pattern]));
  storage.setItem(DAILY_GOAL_KEY, "34");
  storage.setItem("xianjian:calibration:v1", "private-calibration");
  storage.setItem("unrelated", "unrelated-preference");
  return storage;
}

async function archive(scope: ExportScope = single) {
  const preview = await prepareExport(scope, read);
  const bytes = await buildVerifiedExport(preview, read, original);
  return new File([bytes as BlobPart], "弦间.zip");
}

test("清空曲库后仍可备份并恢复全局节奏型和目标，不会夹带旧谱记录", async t => {
  const storage = fixture(t);
  const empty = async <T>(url: string) => (url === "/api/scores" ? { ...library, scores: [] } : []) as T;
  await assert.rejects(prepareExport({ kind: "library" }, empty), /勾选/);
  const preview = await prepareExport({ kind: "library", includePractice: true }, empty);
  const zip = await buildVerifiedExport(preview, empty, original);
  const parsed = await inspectPersonalBackup(new File([zip as BlobPart], "patterns.zip"));
  assert.equal(parsed.practice?.scores.length, 0);
  assert.equal(parsed.practice?.patterns.length, 1);
  storage.removeItem(RHYTHM_STORAGE_KEY);
  storage.removeItem(DAILY_GOAL_KEY);
  assert.equal(restorePracticeBackup(parsed.practice!, []).warning, false);
  assert.equal(readDailyGoal(), 34);
  assert.equal(readPatterns(storage)[0].name, pattern.name);
});

test("分享与默认备份不接触当前浏览器的数据，即便分享请求误传了勾选项", async t => {
  const storage = fixture(t);
  storage.getItem = () => { throw new Error("存储被禁用"); };
  const share = { kind: "share", id: first.id, includePractice: true } as const;
  for (const scope of [share, { kind: "library" }, { kind: "personal", id: first.id }] as const) {
    const file = await archive(scope);
    const checked = await inspectPersonalBackup(file);
    assert.equal(checked.file, file);
    assert.equal(checked.practice, undefined);
    assert.equal(checked.manifest.version, 2);
    assert.doesNotMatch(await file.text(), /personal-practice|personal-pattern|练习数据\.json/);
  }
  await assert.rejects(archive(), /无法读取完整/);
});

test("单谱个人备份仅含该谱的记录，检查后重新打包提交，服务端不会收到浏览器侧数据", async t => {
  fixture(t);
  const file = await archive();
  assert.match(await file.text(), /personal-practice/);
  assert.doesNotMatch(await file.text(), /second-only|private-calibration|unrelated-preference/);
  const checked = await inspectPersonalBackup(file);
  assert.equal(checked.manifest.version, 4);
  assert.equal(checked.practice!.scores.length, 1);
  assert.equal(checked.practice!.goal, 34);
  assert.match(describePracticeBackup(checked.practice), /日常练习 1 条、专项训练 1 条、评分摘要 2 条、自编节奏型 1 个/);
  assert.doesNotMatch(await checked.file.text(), /personal-practice|personal-pattern|练习数据\.json/);
  const parsed = await parseBackup(new Uint8Array(await checked.file.arrayBuffer()));
  assert.equal(parsed.manifest.version, 2);
  assert.equal(parsed.practice, undefined);
  assert.deepEqual(planBackupRestore(parsed).files[0].bytes, bytes);
});

test("全库导出按清单顺序映射新曲谱，保留日常、专项、自评、旧评分与新评分时长", async t => {
  const storage = fixture(t);
  const { file, practice } = await inspectPersonalBackup(await archive({ kind: "library", includePractice: true }));
  const { scores } = planBackupRestore(await parseBackup(new Uint8Array(await file.arrayBuffer())));
  storage.clear();
  const restored = restorePracticeBackup(practice!, scores);
  assert.equal(restored.warning, false);
  assert.match(restored.message, /5 条/);
  assert.equal(scores.length, 2);
  const [b, a] = scores;
  assert.notEqual(b.id, second.id);
  assert.deepEqual(readPracticeLog(b.id).map(row => row.note), ["second-only"]);
  assert.deepEqual(readPracticeLog(a.id), [record]);
  assert.deepEqual(readJournal(a.id), [drill]);
  assert.deepEqual(readPerformances(a.id), [{ ...result, at: 350, ms: 25000 }, result]);
  assert.deepEqual(readPerformances(b.id), []);
  assert.equal(readDailyGoal(), 34);
  assert.deepEqual(readPatterns(storage), [pattern]);
  assert.deepEqual(readJournal(first.id), []);
});

test("练习数据变动阻止下载旧快照，损坏来源不得以空历史替代", async t => {
  const storage = fixture(t);
  const preview = await prepareExport(single, read);
  storage.setItem(DAILY_GOAL_KEY, "42");
  await assert.rejects(buildVerifiedExport(preview, read, original), /变化/);
  storage.setItem(journalKey(first.id), "{");
  await assert.rejects(prepareExport(single, read), /无法读取完整/);
  await archive({ kind: "personal", id: first.id });
});

test("检查版本、练习数据的归属、数量与私密字段，异常时不写曲谱也不写记录", async t => {
  const storage = fixture(t);
  const file = await archive();
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const raw: PracticeBackup = JSON.parse(await zip.file(BACKUP_PRACTICE)!.async("text"));
  const inspect = async () => inspectPersonalBackup(new File([await zip.generateAsync({ type: "arraybuffer" })], "bad.zip"));
  for (const mutate of [
    (v: PracticeBackup) => { v.scores[0].scoreId = second.id; },
    (v: PracticeBackup) => { v.goal = 241; },
    (v: PracticeBackup) => { v.scores[0].training.push(v.scores[0].training[0]); },
    (v: PracticeBackup) => { v.scores[0].performances = Array(51).fill(result); },
    (v: PracticeBackup) => { Object.assign(v.scores[0].performances[0], { samples: [0.25] }); },
    (v: PracticeBackup) => { v.patterns[0].id = "preset"; },
  ]) {
    const copy = structuredClone(raw);
    mutate(copy);
    zip.file(BACKUP_PRACTICE, JSON.stringify(copy));
    await assert.rejects(inspect(), /练习数据/);
  }
  zip.remove(BACKUP_PRACTICE);
  await assert.rejects(inspect(), /版本/);
  const manifest = JSON.parse(await zip.file(BACKUP_MANIFEST)!.async("text"));
  zip.file(BACKUP_MANIFEST, JSON.stringify({ ...manifest, version: 2 }));
  zip.file(BACKUP_PRACTICE, JSON.stringify(raw));
  await assert.rejects(inspect(), /版本/);
  assert.equal(storage.getItem(DAILY_GOAL_KEY), "34");
});

test("保留用户目标与节奏型，同名同内容跳过、重名和重复 ID 自动避让，容量不足时提示", async t => {
  const storage = fixture(t);
  const { practice } = await inspectPersonalBackup(await archive());
  const collision = { ...rhythmPresets("4/4")[1], id: pattern.id, name: pattern.name.toUpperCase() };
  storage.setItem(RHYTHM_STORAGE_KEY, JSON.stringify([collision]));
  storage.setItem(DAILY_GOAL_KEY, "17");
  const firstRun = restorePracticeBackup(practice!, [{ id: "new" }]);
  assert.equal(firstRun.warning, false);
  assert.match(firstRun.message, /重名/);
  const saved = readPatterns(storage);
  assert.deepEqual(saved[0], collision);
  assert.notEqual(saved[1].id, pattern.id);
  assert.match(saved[1].name, /副本/);
  assert.equal(readDailyGoal(), 17);
  assert.match(restorePracticeBackup(practice!, [{ id: "copy" }]).message, /跳过 1 个/);
  assert.deepEqual(readPatterns(storage), saved);

  const full = Array.from({ length: 100 }, (_, i) => ({ ...collision, id: "user:" + i, name: String(i) }));
  storage.setItem(RHYTHM_STORAGE_KEY, JSON.stringify(full));
  const last = restorePracticeBackup(practice!, [{ id: "last" }]);
  assert.ok(last.warning);
  assert.match(last.message, /已达 100 个上限/);
  assert.deepEqual(readPatterns(storage), full);
  assert.deepEqual(readJournal("last"), [drill]);
});

test("异名同内容节奏型均保留，自动更名避开本次备份的名称，重复导入不增加副本", async t => {
  const storage = fixture(t);
  const namedCopy = { ...pattern, id: "user:alias", name: pattern.name + "（副本）" };
  storage.setItem(RHYTHM_STORAGE_KEY, JSON.stringify([pattern, namedCopy]));
  const { practice } = await inspectPersonalBackup(await archive());
  const conflict = { ...rhythmPresets("4/4")[1], id: pattern.id, name: pattern.name };
  storage.setItem(RHYTHM_STORAGE_KEY, JSON.stringify([conflict]));
  const first = restorePracticeBackup(practice!, [{ id: "first" }]);
  assert.equal(first.warning, false);
  const saved = readPatterns(storage);
  assert.deepEqual(saved.map(p => p.name), [pattern.name, pattern.name + "（副本 2）", namedCopy.name]);
  assert.deepEqual(saved[1].steps, namedCopy.steps);
  const second = restorePracticeBackup(practice!, [{ id: "second" }]);
  assert.match(second.message, /跳过 2 个/);
  assert.deepEqual(readPatterns(storage), saved);
  storage.setItem(RHYTHM_STORAGE_KEY, "{");
  const third = restorePracticeBackup(practice!, [{ id: "third" }]);
  assert.ok(third.warning);
  assert.equal(storage.getItem(RHYTHM_STORAGE_KEY), "{");
});

test("写入超出配额回滚本次迁移，不覆盖已有目标曲谱记录", async t => {
  const storage = fixture(t);
  const { practice } = await inspectPersonalBackup(await archive());
  storage.clear();
  const write = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === RHYTHM_STORAGE_KEY) throw new Error("没有空间");
    write(key, value);
  };
  const result = restorePracticeBackup(practice!, [{ id: "target" }]);
  assert.ok(result.warning);
  assert.equal(storage.length, 0);
  storage.setItem = write;
  const read = storage.getItem;
  let changes = 0;
  storage.getItem = key => {
    if (key === RHYTHM_STORAGE_KEY && ++changes === 2) write(key, "其他窗口最新的节奏型");
    return read(key);
  };
  assert.ok(restorePracticeBackup(practice!, [{ id: "target" }]).warning);
  assert.equal(read(RHYTHM_STORAGE_KEY), "其他窗口最新的节奏型");
  assert.equal(storage.length, 1);
  storage.getItem = read;
  storage.clear();
  write(journalKey("target"), "本机已有记录");
  assert.ok(restorePracticeBackup(practice!, [{ id: "target" }]).warning);
  assert.equal(storage.getItem(journalKey("target")), "本机已有记录");
  assert.ok(restorePracticeBackup(practice!, []).warning);
  assert.ok(restorePracticeBackup(practice!, [{ id: first.id }]).warning);
  assert.equal(storage.length, 1);
});
