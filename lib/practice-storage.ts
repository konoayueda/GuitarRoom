import { clearPerformances, performanceKey, readPerformances } from "./performance-history";
import { clearPracticeLog, practiceLogKey, readPracticeLog } from "./practice-log";
import { clearJournal, journalKey, readJournal } from "./training-journal";

const stores = [
  { name: "日常练习与补记", key: practiceLogKey, read: readPracticeLog, clear: clearPracticeLog },
  { name: "换指与节奏训练", key: journalKey, read: readJournal, clear: clearJournal },
  { name: "演奏评分", key: performanceKey, read: readPerformances, clear: clearPerformances },
];

export function practiceStores(scoreId: string) {
  return stores.map(({ name, key, read, clear }) => {
    let damaged = false, count = 0;
    let raw: string | null;
    try {
      raw = localStorage.getItem(key(scoreId));
    } catch {
      return { name, count, damaged, blocked: true };
    }
    try {
      count = read(scoreId, () => { damaged = true; }).length;
    } catch { damaged = true; }
    return {
      name, count, damaged, blocked: false,
      remove() {
        // Never clear a newer session saved in a different window after preview.
        if (localStorage.getItem(key(scoreId)) !== raw)
          throw new Error("记录已变更。请关闭后重新核对。");
        if (!clear(scoreId)) throw new Error("清空失败，请检查浏览器存储权限。");
      },
    };
  });
}
