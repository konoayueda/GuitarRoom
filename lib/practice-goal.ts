export const DAILY_GOAL_KEY = "xianjian:daily-goal:v1";
export const DEFAULT_GOAL = 20;

export function parseDailyGoal(raw: string | null) {
  if (!raw || !/^[1-9]\d{0,2}$/.test(raw)) return;
  const minutes = Number(raw);
  if (minutes <= 240) return minutes;
}

export function readDailyGoal() {
  try {
    return parseDailyGoal(localStorage.getItem(DAILY_GOAL_KEY)) ?? DEFAULT_GOAL;
  } catch {
    return DEFAULT_GOAL;
  }
}

export function saveDailyGoal(minutes: number) {
  if (parseDailyGoal(String(minutes)) === undefined) return false;
  try {
    localStorage.setItem(DAILY_GOAL_KEY, String(minutes));
    return true;
  } catch {
    return false;
  }
}
