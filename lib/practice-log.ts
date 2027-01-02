import { z } from "zod";
import type { TrainingStats } from "./training-tempo";

export const PRACTICE_LOG_LIMIT = 500;
export const practiceLogKey = (scoreId: string) => "xianjian:practice-log:v1:" + scoreId;

export const practiceLogSchema = z.object({
  id: z.string().min(1).max(80),
  at: z.number().int().nonnegative().max(8.64e15),
  kind: z.enum(["play", "scroll", "manual"]),
  ms: z.number().int().positive().max(86400000),
  bpm: z.number().min(1).max(300).optional(),
  loops: z.number().int().nonnegative().safe().optional(),
  label: z.string().trim().min(1).max(128),
  note: z.string().trim().max(120).optional(),
}).strict().refine(row => row.kind !== "manual" || (row.ms >= 60000 && row.ms <= 720 * 60000),
  "补记时长应在 1 到 720 分钟之间。");
export type PracticeLog = z.infer<typeof practiceLogSchema>;

const latestFirst = (a: PracticeLog, b: PracticeLog) => b.at - a.at;

// Let updates fail on unavailable or unreadable storage. A read failure must
// never turn into overwriting the entire log with a single new row.
function stored(key: string): PracticeLog[] {
  const raw = localStorage.getItem(key);
  if (raw === null) return [];
  const rows = z.array(practiceLogSchema).max(PRACTICE_LOG_LIMIT).parse(JSON.parse(raw));
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("练习记录编号重复");
  return rows.sort(latestFirst);
}

export function readPracticeLog(scoreId: string, onError?: (scoreId: string) => void): PracticeLog[] {
  try { return stored(practiceLogKey(scoreId)); }
  catch { onError?.(scoreId); return []; }
}

export function savePracticeLog(scoreId: string, entry: PracticeLog): boolean {
  const key = practiceLogKey(scoreId);
  try {
    const row = practiceLogSchema.parse(entry);
    const rest = stored(key).filter(item => item.id !== row.id);
    const rows = [row, ...rest].sort(latestFirst).slice(0, PRACTICE_LOG_LIMIT);
    if (!rows.includes(row)) return false;
    localStorage.setItem(key, JSON.stringify(rows));
    return true;
  } catch { return false; }
}

export function deletePracticeLog(scoreId: string, id: string): boolean {
  const key = practiceLogKey(scoreId);
  try {
    const rows = stored(key);
    const kept = rows.filter(row => row.id !== id);
    if (rows.length === kept.length) return false;
    if (kept.length) localStorage.setItem(key, JSON.stringify(kept));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

export function clearPracticeLog(scoreId: string): boolean {
  try { localStorage.removeItem(practiceLogKey(scoreId)); return true; }
  catch { return false; }
}

// A full short passage still counts at high tempo. Ignore accidental starts.
export function playbackLog(label: string, stats: TrainingStats): PracticeLog | undefined {
  const { elapsedMs: ms, completedLoops: loops, bpm } = stats;
  if (ms <= 0 || (ms < 1000 && !loops)) return;
  return { id: crypto.randomUUID(), at: Date.now(), kind: "play", label, ms, loops, bpm };
}

export function scrollTimer() {
  let elapsed = 0;
  return {
    advance(deltaMs: number) {
      // Follow the scrolling step cap, including after a suspended animation.
      elapsed += Math.max(0, Math.min(80, deltaMs));
    },
    finish(label: string): PracticeLog | undefined {
      const ms = Math.round(elapsed);
      elapsed = 0;
      if (ms < 1000) return;
      return { id: crypto.randomUUID(), at: Date.now(), kind: "scroll", label, ms };
    },
  };
}
