"use client";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import type { Score } from "@/lib/models";
import {
  createNoteDraft, forgetNote, readNoteDrafts, sessionKey, type NoteDraft,
} from "@/lib/note-drafts";

type ActiveNote = { draft: NoteDraft; cached: boolean };
type Save = (id: string, expected: string, text: string) => Promise<Score>;

export function useNoteDrafts() {
  const [active, setActive] = useState<Record<string, ActiveNote>>({});
  const [available, setAvailable] = useState<NoteDraft[]>([]);
  const current = useRef(active);
  const pending = useRef(new Set<string>());
  const [saving, setSaving] = useState<string[]>([]);
  const restore = useCallback((scores: Score[]) => {
    try {
      const found = readNoteDrafts(localStorage, scores);
      const next = { ...current.current };
      const others = [];
      for (const draft of found) {
        const id = draft.scoreId;
        if (next[id]?.draft.key === draft.key) continue;
        if (!next[id] && sessionStorage.getItem(sessionKey(id)) === draft.key)
          next[id] = { draft, cached: true };
        else others.push(draft);
      }
      current.current = next;
      setActive(next);
      setAvailable(others);
    } catch {
      // Private browser contexts may have no persistent storage.
    }
  }, []);

  function set(id: string, draft?: NoteDraft) {
    const next = { ...current.current };
    const previous = next[id];
    if (draft) {
      let cached = false;
      try {
        localStorage.setItem(draft.key, JSON.stringify(draft));
        cached = true;
        sessionStorage.setItem(sessionKey(id), draft.key);
      } catch {
        if (!cached && previous?.cached !== false)
          toast.warning("浏览器无法暂存笔记，关闭前请先保存。");
      }
      next[id] = { draft, cached };
    } else {
      delete next[id];
      try {
        if (previous) forgetNote(localStorage, previous.draft);
        sessionStorage.removeItem(sessionKey(id));
      } catch { /* The in-memory draft still works without storage. */ }
    }
    current.current = next;
    setActive(next);
  }

  function discardOther(draft: NoteDraft) {
    try { forgetNote(localStorage, draft); } catch { /* Browser storage unavailable. */ }
    setAvailable(old => old.filter(d => d.key !== draft.key));
  }
  function remove(score: Score) {
    set(score.id);
    try {
      for (const draft of readNoteDrafts(localStorage, [score]))
        forgetNote(localStorage, draft);
    } catch { /* Only local drafts are affected. */ }
    setAvailable(old => old.filter(d => d.scoreId !== score.id));
  }
  function editor(score: Score) {
    const id = score.id;
    const entry = active[id], draft = entry?.draft;
    const recovered = available.find(d => d.scoreId === id && d.text !== score.note);
    return {
      text: draft?.text ?? score.note,
      dirty: !!draft,
      cached: entry?.cached,
      saving: saving.includes(id),
      conflict: !!draft && draft.base !== score.note && draft.text !== score.note,
      recovered: !draft ? recovered : undefined,
      change(text: string) {
        set(id, text === score.note && !pending.current.has(id)
          ? undefined : createNoteDraft(score, text, current.current[id]?.draft));
      },
      discard() { set(id); },
      recover() {
        if (!recovered) return;
        set(id, { ...createNoteDraft(score, recovered.text), base: recovered.base });
        if (current.current[id]?.cached) discardOther(recovered);
      },
      dismiss() { if (recovered) discardOther(recovered); },
      async save(write: Save) {
        if (!draft || pending.current.has(id)) return;
        pending.current.add(id);
        setSaving([...pending.current]);
        try {
          const result = await write(id, score.note, draft.text);
          const latest = current.current[id]?.draft;
          // A completed request must not erase a keystroke made while saving.
          if (latest) {
            if (latest.text === result.note) set(id);
            else set(id, { ...latest, base: result.note });
          }
          if (latest && latest.text !== result.note)
            toast.success("已保存上一版，新的修改仍在草稿中");
          else toast.success("笔记已保存", { duration: 1800 });
        } catch (e) {
          toast.error((e as Error).message);
        } finally {
          pending.current.delete(id);
          setSaving([...pending.current]);
        }
      },
    };
  }
  return { active, restore, editor, remove };
}
export type NoteEditor = ReturnType<ReturnType<typeof useNoteDrafts>["editor"]>;
