import type { PracticeLog } from "./practice-log";
import { practiceDay } from "./practice-stats";

export type ManualFields = {
  day: string;
  minutes: string;
  bpm: string;
  note: string;
};

// The date is a local calendar day. A UTC midnight would move a saved entry
// to the previous day in some time zones. Keep the original time on edits.
export function manualEntry(fields: ManualFields, id: string, now: number, previousAt?: number): PracticeLog {
  const { day, minutes, bpm } = fields;
  const note = fields.note.trim();
  const noon = new Date(day + "T12:00:00").getTime();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(noon) || noon < 0 ||
      practiceDay(noon) !== day || day > practiceDay(now)) throw new Error("请选择有效的练习日期，最晚到今天。");
  if (!/^\d+$/.test(minutes) || +minutes < 1 || +minutes > 720)
    throw new Error("时长请填写 1 到 720 之间的整数分钟。");
  if (bpm && (!/^\d+$/.test(bpm) || +bpm < 1 || +bpm > 300))
    throw new Error("速度请填写 1 到 300 之间的整数，或留空。");
  if (note.length > 120) throw new Error("练习心得最多 120 个字。");
  const at = previousAt !== undefined && practiceDay(previousAt) === day ? previousAt
    : day === practiceDay(now) ? now : noon;
  return {
    id, kind: "manual", label: "自主练习", at, ms: Number(minutes) * 60000,
    bpm: bpm ? Number(bpm) : undefined, note: note || undefined,
  };
}

export function practiceDuration(ms: number) {
  if (!ms) return "0 分钟";
  if (ms < 1000) return "不到 1 秒";
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return Math.floor(minutes / 60) + " 小时" + (minutes % 60 ? " " + minutes % 60 + " 分" : "");
  if (!minutes) return seconds + " 秒";
  return minutes + (seconds % 60 ? " 分 " + seconds % 60 + " 秒" : " 分钟");
}
