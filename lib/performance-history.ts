import { z } from "zod";
import type { PerformanceResult } from "./performance-score";

const points = z.number().int().min(0).max(100);
const summary = z.object({
  at: z.number().int().nonnegative().max(8.64e15),
  ms: z.number().int().positive().safe().optional(),
  label: z.string().max(128),
  bpm: z.number().min(15).max(240),
  total: points, rhythm: points, pitch: points.nullable(),
  onTime: z.number().int().nonnegative().safe(),
  expected: z.number().int().positive().safe(),
  missed: z.number().int().nonnegative().safe(),
  extra: z.number().int().nonnegative().safe(),
});
export type PerformanceSummary = z.infer<typeof summary>;
const PERFORMANCE_LIMIT = 50;
export const performanceHistorySchema = z.array(summary.strict()).max(PERFORMANCE_LIMIT);
export const performanceKey = (scoreId: string) => "xianjian:performance:v1:" + scoreId;

const calibrationKey = "xianjian:calibration:v1";
const calibration = z.object({
  a4: z.number().int().min(430).max(450),
  latencyMs: z.number().int().min(-100).max(300).multipleOf(10),
});
export function readCalibration() {
  try { return calibration.parse(JSON.parse(localStorage.getItem(calibrationKey) ?? "null")); }
  catch { return { a4: 440, latencyMs: 0 }; }
}

// The device choice and permission state are never persisted by the app.
export function saveCalibration(value: z.infer<typeof calibration>) {
  try {
    localStorage.setItem(calibrationKey, JSON.stringify(calibration.parse(value)));
    return true;
  } catch { return false; }
}

/** Only completed aggregate scores. No input samples, note events or device IDs. */
export function readPerformances(scoreId: string, onReadError?: (scoreId: string) => void): PerformanceSummary[] {
  const raw = localStorage.getItem(performanceKey(scoreId));
  if (raw === null) return [];
  const entries: unknown = JSON.parse(raw);
  if (!Array.isArray(entries)) throw new Error("评分记录格式异常");
  const complete = performanceHistorySchema.safeParse(entries);
  if (complete.success) return complete.data;
  onReadError?.(scoreId);
  return entries.slice(0, PERFORMANCE_LIMIT).flatMap(row => {
    const parsed = summary.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

export function savePerformance(scoreId: string, label: string, bpm: number, result: PerformanceResult, ms?: number) {
  if (result.total === null || result.rhythm === null) return false;
  try {
    const entry = summary.parse({ ...result, label, bpm, at: Date.now(), ms });
    const key = performanceKey(scoreId);
    const existing = performanceHistorySchema.parse(JSON.parse(localStorage.getItem(key) ?? "[]"));
    localStorage.setItem(key, JSON.stringify([entry, ...existing].slice(0, PERFORMANCE_LIMIT)));
    return true;
  } catch { return false; }
}

export function clearPerformances(scoreId: string) {
  try { localStorage.removeItem(performanceKey(scoreId)); return true; }
  catch { return false; }
}
