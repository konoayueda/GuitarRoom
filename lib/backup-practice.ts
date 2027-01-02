import { z } from "zod";
import { performanceHistorySchema, performanceKey } from "./performance-history";
import { DAILY_GOAL_KEY, DEFAULT_GOAL, parseDailyGoal } from "./practice-goal";
import { PRACTICE_LOG_LIMIT, practiceLogKey, practiceLogSchema } from "./practice-log";
import { customPatternsSchema, readPatterns } from "./rhythm-pattern";
import { journalSchema, readCompleteJournal } from "./training-journal";

const distinct = (rows: { id: string }[]) => new Set(rows.map(row => row.id)).size === rows.length;
const forScore = z.object({
  scoreId: z.string().min(1).max(100),
  logs: z.array(practiceLogSchema).max(PRACTICE_LOG_LIMIT).refine(distinct),
  training: journalSchema,
  performances: performanceHistorySchema,
}).strict();

export const practiceBackupSchema = z.object({
  scores: z.array(forScore).max(100),
  patterns: customPatternsSchema,
  goal: z.number().int().min(1).max(240),
}).strict();
export type PracticeBackup = z.infer<typeof practiceBackupSchema>;

// Read only the selected scores and two explicit cross-score preferences.
// Never enumerate storage (there may be unrelated drafts or device settings).
export function collectPracticeBackup(scores: { id: string }[]): PracticeBackup {
  try {
    const rawGoal = localStorage.getItem(DAILY_GOAL_KEY);
    const goal = rawGoal === null ? DEFAULT_GOAL : parseDailyGoal(rawGoal);
    return practiceBackupSchema.parse({
      goal,
      patterns: readPatterns(localStorage),
      scores: scores.map(({ id }) => ({
        scoreId: id,
        logs: JSON.parse(localStorage.getItem(practiceLogKey(id)) ?? "[]"),
        training: readCompleteJournal(id),
        performances: JSON.parse(localStorage.getItem(performanceKey(id)) ?? "[]"),
      })),
    });
  } catch {
    throw new Error("当前浏览器无法读取完整的练习数据。请检查存储权限和本地记录，或取消勾选后仅备份曲谱和指型。");
  }
}

export function describePracticeBackup(practice?: PracticeBackup) {
  if (!practice) return "";
  const logs = practice.scores.reduce((n, row) => n + row.logs.length, 0);
  const training = practice.scores.reduce((n, row) => n + row.training.length, 0);
  const performances = practice.scores.reduce((n, row) => n + row.performances.length, 0);
  return "日常练习 " + logs + " 条、专项训练 " + training + " 条、评分摘要 " +
    performances + " 条、自编节奏型 " + practice.patterns.length + " 个，每日目标 " +
    practice.goal + " 分钟。";
}
