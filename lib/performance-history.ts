import { z } from "zod";
import type { PerformanceResult } from "./performance-score";

const points = z.number().int().min(0).max(100);
const summary = z.object({
  at: z.number().int().nonnegative().max(8.64e15),
  label: z.string().max(128),
  bpm: z.number().min(15).max(240),
  total: points, rhythm: points, pitch: points.nullable(),
  onTime: z.number().int().nonnegative(),
  expected: z.number().int().positive(),
  missed: z.number().int().nonnegative(),
  extra: z.number().int().nonnegative(),
});
export type PerformanceSummary = z.infer<typeof summary>;
const key = (scoreId: string) => "xianjian:performance:v1:" + scoreId;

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
export function readPerformances(scoreId: string): PerformanceSummary[] {
  const raw = localStorage.getItem(key(scoreId));
  if (!raw) return [];
  const entries: unknown = JSON.parse(raw);
  if (!Array.isArray(entries)) throw new Error("评分记录格式异常");
  return entries.slice(0, 50).flatMap(row => {
    const parsed = summary.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

export function savePerformance(scoreId: string, label: string, bpm: number, result: PerformanceResult) {
  if (result.total === null || result.rhythm === null) return false;
  try {
    const entry = summary.parse({ ...result, label, bpm, at: Date.now() });
    const updated = [entry, ...readPerformances(scoreId)].slice(0, 50);
    localStorage.setItem(key(scoreId), JSON.stringify(updated));
    return true;
  } catch { return false; }
}

export function clearPerformances(scoreId: string) {
  try { localStorage.removeItem(key(scoreId)); return true; }
  catch { return false; }
}
