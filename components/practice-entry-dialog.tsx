"use client";
import { useState } from "react";
import type { Score } from "@/lib/models";
import { practiceDay, type PracticeEvent } from "@/lib/practice-stats";
import { manualEntry, practiceDuration } from "@/lib/practice-entry";
import { saveDailyGoal } from "@/lib/practice-goal";
import { readPracticeLog, savePracticeLog, deletePracticeLog } from "@/lib/practice-log";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

export type PracticeDialog =
  | { type: "goal"; minutes: number }
  | { type: "entry"; scoreId: string; day: string; edit?: PracticeEvent }
  | { type: "remove"; event: PracticeEvent };

export default function PracticeEntryDialog({ dialog, scores, onClose, onSaved }: {
  dialog: PracticeDialog;
  scores: Score[];
  onClose: () => void;
  onSaved: (message: string, entry?: { scoreId: string; day: string }) => void;
}) {
  const [error, setError] = useState("");
  const entry = dialog.type === "entry" ? dialog : undefined;
  const edit = entry?.edit;
  const remove = dialog.type === "remove" ? dialog.event : undefined;
  const [today] = useState(() => practiceDay(Date.now()));
  const title = remove ? "删除这次练习？" : entry ? edit ? "修改补记" : "补记练习" : "设置每日目标";

  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const field = (key: string) => String(data.get(key) ?? "").trim();
    if (dialog.type === "goal") {
      if (!saveDailyGoal(Number(field("goal")))) return setError("未能保存，请检查浏览器存储权限和目标分钟数。");
      return onSaved("每日目标已更新");
    }
    if (remove) {
      const current = readPracticeLog(remove.scoreId).find(row => row.id === remove.id);
      if (!current || current.kind !== remove.kind || current.at !== remove.at ||
          current.ms !== remove.ms || current.note !== remove.note || current.bpm !== remove.bpm)
        return setError("这条记录已变更。请关闭后重新选择。");
      if (!deletePracticeLog(remove.scoreId, remove.id)) return setError("删除失败，请检查记录是否仍在或浏览器是否允许存储。");
      return onSaved("已删除这次练习");
    }
    const scoreId = edit?.scoreId ?? field("scoreId");
    if (!scores.some(score => score.id === scoreId)) return setError("请选择一份曲谱。");
    try {
      if (edit) {
        const current = readPracticeLog(scoreId).find(row => row.id === edit.id);
        if (!current || current.kind !== "manual" || current.at !== edit.at ||
            current.ms !== edit.ms || current.note !== edit.note || current.bpm !== edit.bpm)
          return setError("这条记录已变更。请关闭后重新选择。");
      }
      const day = field("day");
      const item = manualEntry({
        day, minutes: field("minutes"), bpm: field("bpm"), note: field("note"),
      }, edit?.id ?? crypto.randomUUID(), Date.now(), edit?.at);
      if (!savePracticeLog(scoreId, item))
        return setError("未能写入。请检查浏览器存储空间与权限，每曲只保留最近 500 条日常记录。");
      onSaved(edit ? "补记已更新" : "已补记练习", { scoreId, day });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="pc-dialog">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {remove ? "「" + remove.title + "」 · " + remove.day + " · " + practiceDuration(remove.ms) + "。删除后无法撤销，曲谱和笔记会保留。"
            : entry ? "把线下练习计入当天时长。已自动计时的部分无需再填。"
              : "按本地日期统计全曲库的练习时长。目标保存在当前浏览器。"}
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={event => { event.preventDefault(); submit(event.currentTarget); }}>
        {dialog.type === "goal" &&
          <label>每天练习几分钟？<input name="goal" type="number" min="1" max="240" required
            defaultValue={dialog.minutes} inputMode="numeric" /><small>可设为 1 到 240 分钟</small></label>}
        {entry && <>
          <label>曲谱<select name="scoreId" defaultValue={entry.scoreId} disabled={!!edit} required>
            {scores.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select></label>
          <label>练习日期<input type="date" name="day" defaultValue={entry.day} required min="1970-01-01" max={today} /></label>
          <div className="pc-pair">
            <label>时长（分钟）<input type="number" name="minutes" required defaultValue={edit ? edit.ms / 60000 : 15}
              inputMode="numeric" min="1" max="720" /></label>
            <label>速度（BPM）<input type="number" name="bpm" placeholder="选填" defaultValue={edit?.bpm}
              inputMode="numeric" min="1" max="300" /></label>
          </div>
          <label>练习心得<textarea name="note" maxLength={120} rows={3}
            placeholder="选填，例如「副歌换把还要再慢一点」" defaultValue={edit?.note} /></label>
        </>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <DialogFooter>
          <button className="button secondary-button" type="button" onClick={onClose}>取消</button>
          <button className="button primary" type="submit">
            {remove ? "确认删除记录" : entry ? edit ? "保存修改" : "保存补记" : "保存目标"}
          </button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
