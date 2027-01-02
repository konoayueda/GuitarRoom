import { z } from "zod";
import type { TrainingStats } from "./training-tempo";
import type { TrainingPair } from "./training-analysis";

const ratings = ["hard", "steady", "easy"] as const;
export type Rating = typeof ratings[number];
export const ratingNames = { hard: "吃力", steady: "还行", easy: "顺畅" };
const baseRecord = z.object({
  id: z.string().min(1).max(80),
  key: z.string().min(1).max(200),
  at: z.number().int().nonnegative().max(8.64e15),
  startBpm: z.number().positive().max(240),
  bpm: z.number().positive().max(240),
  loops: z.number().int().nonnegative().safe(),
  ms: z.number().int().positive().safe(),
  progressive: z.boolean(),
  rating: z.enum(ratings).optional(),
});
const changeRecord = baseRecord.extend({
  from: z.string().max(128),
  to: z.string().max(128),
  fromBar: z.number().int().positive().safe(),
  toBar: z.number().int().positive().safe(),
});
const rhythmRecord = baseRecord.extend({
  rhythm: z.object({
    name: z.string().min(1).max(80),
    chord: z.string().max(128),
    meter: z.enum(["4/4", "3/4", "6/8"]),
    clickOnly: z.boolean(),
  }),
});
const recordSchema = z.union([rhythmRecord, changeRecord]);
const trainingRecordSchema = z.union([
  rhythmRecord.extend({ rhythm: rhythmRecord.shape.rhythm.strict() }).strict(),
  changeRecord.strict(),
]);
export type TrainingRecord = z.infer<typeof recordSchema>;
export type DrillInfo = Pick<z.infer<typeof changeRecord>, "key" | "from" | "to" | "fromBar" | "toBar">;
export type RhythmInfo = Pick<z.infer<typeof rhythmRecord>, "key" | "rhythm">;

export function makeRecord(info: DrillInfo | RhythmInfo, startBpm: number, progressive: boolean,
  stats: TrainingStats, at = Date.now()): TrainingRecord | undefined {
  if (stats.elapsedMs <= 0) return;
  return {
    ...info, id: crypto.randomUUID(), at, progressive,
    loops: stats.completedLoops, ms: Math.max(1, Math.round(stats.elapsedMs)),
    // Crossing a tempo boundary alone does not mean the faster lap was completed.
    startBpm, bpm: stats.completedBpm ?? startBpm,
  };
}

export const journalKey = (scoreId: string) => "xianjian:training:v1:" + scoreId;
const JOURNAL_LIMIT = 200;
export const journalSchema = z.array(trainingRecordSchema).max(JOURNAL_LIMIT)
  .refine(rows => new Set(rows.map(row => row.id)).size === rows.length);

export function parseRecords(raw: string | null): TrainingRecord[] {
  if (!raw) return [];
  try {
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) return [];
    const valid = new Map<string, TrainingRecord>();
    for (const row of rows.slice(0, JOURNAL_LIMIT)) {
      const entry = recordSchema.safeParse(row);
      if (entry.success && !valid.has(entry.data.id)) valid.set(entry.data.id, entry.data);
    }
    return [...valid.values()].sort((a, b) => b.at - a.at);
  } catch { return []; }
}

// Never place this private journal in the arrangement or the score share.
const pending = new Map<string, TrainingRecord[]>();
function mergeRecords(recent: TrainingRecord[], stored: TrainingRecord[]) {
  const ids = new Set(recent.map(r => r.id));
  return [...recent, ...stored.filter(r => !ids.has(r.id))].sort((a, b) => b.at - a.at).slice(0, JOURNAL_LIMIT);
}

// Saving or backing up must fail closed if the stored JSON is damaged.
// Read-only displays may still show the valid portion with a warning.
export function readCompleteJournal(scoreId: string) {
  const key = journalKey(scoreId);
  const stored = journalSchema.parse(JSON.parse(localStorage.getItem(key) ?? "[]"));
  return mergeRecords(pending.get(key) ?? [], stored);
}

export function readJournal(scoreId: string, onReadError?: (scoreId: string) => void) {
  const key = journalKey(scoreId);
  const unsaved = pending.get(key) ?? [];
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
    return mergeRecords(unsaved, journalSchema.parse(JSON.parse(raw ?? "[]")));
  } catch {
    onReadError?.(scoreId);
    return mergeRecords(unsaved, parseRecords(raw));
  }
}

export function saveRecord(scoreId: string, item: TrainingRecord) {
  const key = journalKey(scoreId);
  const parsed = trainingRecordSchema.safeParse(item);
  if (!parsed.success) return false;
  const edits = mergeRecords([parsed.data], pending.get(key) ?? []);
  try {
    const records = mergeRecords([parsed.data], readCompleteJournal(scoreId));
    localStorage.setItem(key, JSON.stringify(records));
    pending.delete(key);
    return true;
  } catch {
    pending.set(key, edits);
    return false;
  }
}

export function clearJournal(scoreId: string) {
  const key = journalKey(scoreId);
  try {
    localStorage.removeItem(key);
    pending.delete(key);
    return true;
  } catch { return false; }
}

export function dayStart(now: number) {
  return new Date(now).setHours(0, 0, 0, 0);
}

export function durationLabel(ms: number) {
  if (ms > 0 && ms < 1000) return "不到 1 秒";
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

export function suggestedStart(pair: TrainingPair, last: TrainingRecord | undefined, bpm: number) {
  const adjusted = !last ? pair.startBpm : last.rating === "hard" ? last.bpm * 0.85 :
    last.rating === "easy" ? last.bpm + 5 : last.bpm;
  return Math.max(30, Math.min(bpm, Math.round(adjusted)));
}

/** Rank from previous days so completing a task doesn't remove it from today's
 * list. Track progress from this local day only, including fixed-speed drills. */
export function dailyTraining(pairs: TrainingPair[], records: TrainingRecord[], bpm: number, now: number) {
  const today = dayStart(now);
  const history = new Map<string, TrainingRecord[]>();
  for (const r of records) {
    if ("rhythm" in r || r.at > now) continue;
    if (!history.has(r.key)) history.set(r.key, []);
    history.get(r.key)!.push(r);
  }
  return pairs.map(pair => {
    const past = history.get(pair.key) ?? [];
    const previous = past.find(r => r.at < today && (r.loops || r.rating));
    const last = past.find(r => r.loops || r.rating);
    const done = past.filter(r => r.at >= today).reduce((n, r) => n + r.loops, 0);
    const days = previous ? Math.max(1, Math.round((today - dayStart(previous.at)) / 86400000)) : 0;
    const priority = pair.score + (!previous ? 20 :
      (previous.rating === "hard" ? 65 : previous.rating === "easy" ? -30 : 0) + Math.min(36, days * 4));
    const goal = previous?.rating === "hard" ? 6 : pair.stars >= 4 ? 5 : 3;
    const reason = done >= goal ? "已完成" : done > 0 ? "继续练习" :
      !previous ? "初次练习" : previous.rating === "hard" ? "上次吃力" :
      days >= 3 ? "间隔 " + days + " 天" : "巩固换指";
    const startBpm = suggestedStart(pair, last, bpm);
    return { pair, done, goal, reason, priority, startBpm, last };
  }).sort((a, b) => b.priority - a.priority || b.pair.score - a.pair.score).slice(0, 3);
}
