import JSZip from "jszip";
import { BACKUP_MANIFEST, BACKUP_MAX_BYTES, parseBackup } from "./backup";
import type { PracticeBackup } from "./backup-practice";
import { performanceKey } from "./performance-history";
import { DAILY_GOAL_KEY, parseDailyGoal } from "./practice-goal";
import { practiceLogKey } from "./practice-log";
import {
  PATTERN_LIMIT, RHYTHM_STORAGE_KEY, patternNameKey, readPatterns, type RhythmPattern,
} from "./rhythm-pattern";
import { journalKey } from "./training-journal";

export { describePracticeBackup, type PracticeBackup } from "./backup-practice";

/** Validate locally before the confirmation dialog. The local service only
 * receives the score manifest and validated originals, never the sidecar. */
export async function inspectPersonalBackup(file: File) {
  if (file.size > BACKUP_MAX_BYTES)
    throw new Error("备份文件最多 200 MB，请选择网站导出的 ZIP。");
  const { manifest, files, practice } = await parseBackup(new Uint8Array(await file.arrayBuffer()));
  if (!practice) return { manifest, file, practice };
  const archive = new JSZip();
  archive.file(BACKUP_MANIFEST, JSON.stringify({
    ...manifest,
    version: manifest.scores.some(s => s.practiceSegments?.length) ? 3 : 2,
  }));
  for (const [path, original] of files)
    archive.file(path, original.bytes, { createFolders: false });
  const clean = await archive.generateAsync({ type: "uint8array" });
  if (clean.length > BACKUP_MAX_BYTES)
    throw new Error("恢复的原谱超过 200 MB，请从原曲库分批导出。");
  return {
    manifest,
    file: new File([clean as BlobPart], "scores.zip", { type: "application/zip" }),
    practice,
  };
}

function patternContent(p: RhythmPattern) {
  return JSON.stringify([p.meter, p.stepTicks, p.steps.map(s => [s.action, s.strings, !!s.accent])]);
}

function mergePatterns(current: RhythmPattern[], incoming: RhythmPattern[]) {
  const list = [...current];
  const names = new Map(list.map(p => [patternNameKey(p), patternContent(p)]));
  const reserved = new Set(incoming.map(patternNameKey));
  const ids = new Set(list.map(p => p.id));
  let renamed = 0, duplicates = 0, full = 0;
  for (const pattern of incoming) {
    const key = patternContent(pattern);
    const copy = { ...pattern };
    // Two names can intentionally denote identical music. Reserve all names
    // in the incoming library and match repeat imports against prior copies.
    let number = 1;
    let name = patternNameKey(copy);
    while ((names.has(name) && names.get(name) !== key) || (number > 1 && reserved.has(name))) {
      const suffix = number === 1 ? "（副本）" : "（副本 " + number + "）";
      const stem = pattern.name.slice(0, 40 - suffix.length).replace(/[\uD800-\uDBFF]$/, "");
      copy.name = stem + suffix;
      name = patternNameKey(copy);
      number++;
    }
    // Truncated long names may share the same stem and suffix.
    reserved.add(name);
    if (names.get(name) === key) { duplicates++; continue; }
    if (list.length >= PATTERN_LIMIT) { full++; continue; }
    if (ids.has(copy.id)) copy.id = "user:" + crypto.randomUUID();
    if (copy.name !== pattern.name) renamed++;
    list.push(copy);
    names.set(name, key);
    ids.add(copy.id);
  }
  return { list, added: list.length - current.length, duplicates, renamed, full };
}

// localStorage has no transactions. Check every destination before starting
// and roll back only the values still owned by this restore on quota failure.
function applyWrites(storage: Storage, writes: Map<string, string>, patternSnapshot?: string | null) {
  const before = new Map<string, string | null>();
  for (const key of writes.keys()) {
    const value = storage.getItem(key);
    if (value !== (key === RHYTHM_STORAGE_KEY ? patternSnapshot : null))
      throw new Error("目标记录已变化");
    before.set(key, value);
  }
  const done: string[] = [];
  try {
    for (const [key, value] of writes) {
      storage.setItem(key, value);
      done.push(key);
    }
  } catch (error) {
    for (const key of done.reverse()) {
      try {
        if (storage.getItem(key) !== writes.get(key)) continue;
        const previous = before.get(key);
        if (previous == null) storage.removeItem(key);
        else storage.setItem(key, previous);
      } catch { /* The caller reports that practice recovery failed. */ }
    }
    throw error;
  }
}

/** Call only after the server has committed new score copies, in manifest
 * order. A failed local write must never prompt a second server restore. */
export function restorePracticeBackup(practice: PracticeBackup, restored: { id: string }[]) {
  try {
    const sources = new Set(practice.scores.map(row => row.scoreId));
    if (practice.scores.length !== restored.length ||
      new Set(restored.map(score => score.id)).size !== restored.length ||
      restored.some(score => !score.id || sources.has(score.id)))
      return { warning: true, message: "无法对应新曲谱，练习数据未写入。请保留原备份。" };

    const writes = new Map<string, string>();
    let count = 0;
    function record(key: string, rows: { at: number }[]) {
      if (!rows.length) return;
      count += rows.length;
      writes.set(key, JSON.stringify([...rows].sort((a, b) => b.at - a.at)));
    }
    practice.scores.forEach((row, i) => {
      const id = restored[i].id;
      record(practiceLogKey(id), row.logs);
      record(journalKey(id), row.training);
      record(performanceKey(id), row.performances);
    });

    const parts = ["已恢复 " + count + " 条练习和评分记录"];
    let warning = false;
    const rawGoal = localStorage.getItem(DAILY_GOAL_KEY);
    if (rawGoal === null) {
      writes.set(DAILY_GOAL_KEY, String(practice.goal));
      parts.push("每日目标已恢复");
    } else if (parseDailyGoal(rawGoal)) {
      parts.push("保留原每日目标");
    } else {
      warning = true;
      parts.push("本机目标数据异常，请在练习中心重新设置");
    }
    let patternSnapshot: string | null | undefined;
    if (practice.patterns.length) {
      try {
        const raw = localStorage.getItem(RHYTHM_STORAGE_KEY);
        patternSnapshot = raw;
        const merge = mergePatterns(readPatterns({ getItem: () => raw }), practice.patterns);
        if (merge.added) {
          writes.set(RHYTHM_STORAGE_KEY, JSON.stringify(merge.list));
          parts.push("新增 " + merge.added + " 个自编节奏型");
        }
        if (merge.renamed) parts.push("其中 " + merge.renamed + " 个重名已改名");
        if (merge.duplicates) parts.push("跳过 " + merge.duplicates + " 个同名同内容节奏型");
        if (merge.full) {
          warning = true;
          parts.push("已达 100 个上限，另有 " + merge.full + " 个节奏型未恢复");
        }
      } catch {
        warning = true;
        parts.push("无法读取已有节奏型，自编节奏型未恢复");
      }
    }
    applyWrites(localStorage, writes, patternSnapshot);
    return { warning, message: parts.join("，") + "。" };
  } catch {
    return {
      warning: true,
      message: "曲谱已恢复，浏览器未能完成练习数据恢复。请保留原备份，检查浏览器的存储空间和权限。",
    };
  }
}
