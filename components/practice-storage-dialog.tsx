"use client";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { practiceStores } from "@/lib/practice-storage";
import type { Score } from "@/lib/models";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

export default function PracticeStorageDialog({ scores, initialId, onClose, onClear }: {
  scores: Score[];
  initialId: string;
  onClose: () => void;
  onClear: (name: string) => void;
}) {
  const [scoreId, setScoreId] = useState(initialId);
  const [stores, setStores] = useState(() => practiceStores(initialId));
  const [selected, setSelected] = useState<typeof stores[number]>();
  const [error, setError] = useState("");
  const title = scores.find(score => score.id === scoreId)?.title;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="pc-dialog">
      <DialogHeader>
        <DialogTitle>{selected ? "确认清空这类记录？" : "管理练习记录"}</DialogTitle>
        <DialogDescription>
          {selected ?
            "将清空此浏览器中「" + title + "」的全部「" + selected.name + "」记录，包括对应时长" +
             (selected.damaged ? "和无法读取的记录" : "") + "。此操作无法撤销。" :
            "按曲谱、类别清理当前浏览器中的记录。曲谱、笔记、练习段、自编节奏型和每日目标会保留。建议先导出个人备份。"}
        </DialogDescription>
      </DialogHeader>
      {selected ? <>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="pc-clear">
          <button className="button secondary-button" onClick={() => { setSelected(undefined); setError(""); }}>取消</button>
          <button className="button primary" onClick={() => {
            try {
              selected.remove?.();
              onClear(selected.name);
            } catch (err) { setError((err as Error).message); }
          }}>确认清空</button>
        </div>
      </> : <>
        <label>选择曲谱<select value={scoreId} onChange={e => {
          setScoreId(e.target.value);
          setStores(practiceStores(e.target.value));
        }}>
          {scores.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select></label>
        {stores.map(store => <div className="pc-store" key={store.name}>
          <span>{store.name}
            <small>{store.blocked ? "没有存储权限" : store.damaged ? "记录异常，可读 " + store.count + " 条" : store.count + " 条"}</small>
          </span>
          <button className="pc-link" aria-label={"清空" + store.name}
            disabled={store.blocked || (!store.damaged && !store.count)} onClick={() => setSelected(store)}>
            <Trash2 size={15}/>清空
          </button>
        </div>)}
      </>}
    </DialogContent>
  </Dialog>;
}
