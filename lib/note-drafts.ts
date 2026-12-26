import type { Score } from "./models";

export type NoteDraft = {
  key: string;
  scoreId: string;
  createdAt: number;
  base: string;
  text: string;
  changedAt: number;
};
const prefix = "xianjian:note:v1:";
export const sessionKey = (id: string) => "xianjian:active-note:" + id;

export function createNoteDraft(score: Score, text: string, previous?: NoteDraft): NoteDraft {
  return {
    key: previous?.key ?? prefix + crypto.randomUUID(),
    scoreId: score.id,
    createdAt: score.createdAt,
    base: previous?.base ?? score.note,
    text,
    changedAt: Date.now(),
  };
}

// Each editing session owns its record. A second window never has to replace it.
export function readNoteDrafts(storage: Storage, scores: Score[]) {
  const byId = new Map(scores.map(score => [score.id, score]));
  const drafts: NoteDraft[] = [];
  for (let n = 0; n < storage.length; n++) {
    const key = storage.key(n);
    if (!key?.startsWith(prefix)) continue;
    try {
      const draft = JSON.parse(storage.getItem(key) ?? "null") as NoteDraft;
      const score = byId.get(draft.scoreId);
      if (score && draft.key === key &&
          (!draft.createdAt || draft.createdAt === score.createdAt) &&
          typeof draft.base === "string" && typeof draft.text === "string" &&
          draft.text.length <= 4000 && Number.isFinite(draft.changedAt))
        drafts.push(draft);
    } catch {
      // One damaged record should not block recovery of other notes.
    }
  }
  return drafts.sort((a, b) => b.changedAt - a.changedAt);
}

export function forgetNote(storage: Storage, draft: NoteDraft) {
  if (storage.getItem(draft.key) === JSON.stringify(draft))
    storage.removeItem(draft.key);
}
