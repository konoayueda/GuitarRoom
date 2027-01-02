import type { Score } from "./models";
import { readPerformances, type PerformanceSummary } from "./performance-history";
import { readPracticeLog } from "./practice-log";
import { ratingNames, readJournal, type Rating } from "./training-journal";

export const practiceNames = {
  play: "跟练",
  scroll: "自动滚谱",
  change: "换指专项",
  rhythm: "节奏训练",
  assessment: "演奏评分",
  manual: "手动补记",
} as const;
export type PracticeKind = keyof typeof practiceNames;
export type PracticeEvent = {
  id: string;
  scoreId: string;
  title: string;
  kind: PracticeKind;
  at: number;
  day: string;
  label: string;
  ms: number;
  bpm?: number;
  startBpm?: number;
  loops?: number;
  rating?: Rating;
  note?: string;
  assessment?: PerformanceSummary;
};
export type PracticeFilter = {
  scoreId?: string;
  kind?: PracticeKind;
  from?: string;
  to?: string;
};

const pad = (n: number) => String(n).padStart(2, "0");

// Group each session by the local calendar date on which it ended.
export function practiceDay(at: number) {
  const date = new Date(at);
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
}

// Shift the date label, not the timestamp. A local day can be 23 or 25 hours.
export function shiftDay(day: string, offset: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : "";
}

/** Keep a single source for each activity. In particular a scored run is
 * represented only by its summary, even when that summary includes duration. */
export function readPracticeEvents(
  scores: readonly Pick<Score, "id" | "title">[],
  onReadError?: (scoreId: string) => void,
) {
  const events: PracticeEvent[] = [];
  for (const { id: scoreId, title } of scores) {
    for (const row of readPracticeLog(scoreId, onReadError))
      events.push({ ...row, scoreId, title, day: practiceDay(row.at) });
    for (const row of readJournal(scoreId, onReadError)) {
      const { id, at, ms, startBpm, bpm, loops, rating } = row;
      const label = "rhythm" in row
        ? row.rhythm.name + " · " + row.rhythm.meter + " · " + row.rhythm.chord +
          (row.rhythm.clickOnly ? " · 仅节拍" : "")
        : row.from + " → " + row.to + " · 第 " + row.fromBar + " → " + row.toBar + " 小节";
      events.push({
        id, scoreId, title, at, day: practiceDay(at), kind: "rhythm" in row ? "rhythm" : "change",
        label, ms, startBpm, bpm, loops, rating,
      });
    }
    try {
      readPerformances(scoreId, onReadError).forEach((assessment, i) => {
        const { at, label, bpm, ms } = assessment;
        events.push({
          id: at + "-" + i, scoreId, title, at, day: practiceDay(at),
          kind: "assessment", label, ms: ms ?? 0, bpm, assessment,
        });
      });
    } catch { onReadError?.(scoreId); }
  }
  return events.sort((a, b) => b.at - a.at);
}

export function filterPractice(events: readonly PracticeEvent[], { scoreId, kind, from, to }: PracticeFilter) {
  return events.filter(event =>
    (!scoreId || scoreId === event.scoreId) && (!kind || kind === event.kind) &&
    (!from || event.day >= from) && (!to || event.day <= to));
}

export function practiceTotals(events: readonly PracticeEvent[]) {
  const days = new Set<string>();
  let ms = 0, loops = 0, assessed = 0;
  let latestAt: number | undefined, latestBpm: number | undefined;
  let latestScore: number | undefined, bestScore: number | undefined;
  let bpmAt = -1, scoredAt = -1;
  for (const event of events) {
    days.add(event.day);
    ms += event.ms;
    loops += event.loops ?? 0;
    latestAt = Math.max(latestAt ?? 0, event.at);
    if (event.bpm !== undefined && event.at > bpmAt) {
      latestBpm = event.bpm;
      bpmAt = event.at;
    }
    if (event.assessment) {
      assessed++;
      bestScore = Math.max(bestScore ?? 0, event.assessment.total);
      if (event.at > scoredAt) {
        latestScore = event.assessment.total;
        scoredAt = event.at;
      }
    }
  }
  return { count: events.length, ms, days: days.size, loops, latestAt, latestBpm, latestScore, bestScore, assessed };
}

export function practiceByScore(events: readonly PracticeEvent[]) {
  const groups = new Map<string, PracticeEvent[]>();
  for (const event of events) {
    const rows = groups.get(event.scoreId);
    if (rows) rows.push(event);
    else groups.set(event.scoreId, [event]);
  }
  return Array.from(groups, ([scoreId, rows]) => ({
    scoreId, title: rows[0].title, ...practiceTotals(rows),
  })).sort((a, b) => b.ms - a.ms || (b.latestAt ?? 0) - (a.latestAt ?? 0));
}

export function practiceSeries(events: readonly PracticeEvent[], n: number, endDay = practiceDay(Date.now())) {
  const series = Array.from({ length: n }, (_, i) => ({
    day: shiftDay(endDay, i - n + 1), ms: 0, count: 0,
  }));
  const byDay = new Map(series.map(point => [point.day, point]));
  for (const event of events) {
    const point = byDay.get(event.day);
    if (point) {
      point.ms += event.ms;
      point.count++;
    }
  }
  return series;
}

export function practiceStreak(events: readonly PracticeEvent[], today = practiceDay(Date.now())) {
  const days = new Set(events.map(event => event.day));
  let cursor = days.has(today) ? today : shiftDay(today, -1);
  let count = 0;
  while (cursor && days.has(cursor)) {
    count++;
    cursor = shiftDay(cursor, -1);
  }
  return count;
}

type CsvField = number | string | null | undefined;
function csvRow(fields: CsvField[]) {
  return fields.map(field => {
    if (field == null) return "";
    if (typeof field === "number") return String(field);
    // Quoting escapes separators but does not prevent spreadsheet formulas.
    const escaped = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(field) ? "'" + field : field;
    return '"' + escaped.replace(/"/g, '""') + '"';
  }).join(",");
}

export function practiceCsv(events: readonly PracticeEvent[]) {
  const rows = [csvRow([
    "结束日期", "本地时间", "曲谱", "类型", "练习内容", "时长（秒）", "起速（BPM）", "速度（BPM）", "完整遍数",
    "自评", "总分", "节奏分", "音高分", "准时", "应弹", "漏弹", "多弹", "备注",
  ])];
  for (const event of events) {
    const { day, at, title, kind, label, ms, startBpm, bpm, loops, rating, assessment, note } = event;
    // A manual entry has a date only. The timestamp used for sorting is not a reported end time.
    const time = kind === "manual" ? null : new Date(at).toTimeString().slice(0, 8);
    rows.push(csvRow([
      day, time, title, practiceNames[kind], label, ms ? ms / 1000 : null, startBpm, bpm, loops,
      rating && ratingNames[rating], assessment?.total, assessment?.rhythm, assessment?.pitch,
      assessment?.onTime, assessment?.expected, assessment?.missed, assessment?.extra, note,
    ]));
  }
  return "\ufeff" + rows.join("\r\n") + "\r\n";
}
