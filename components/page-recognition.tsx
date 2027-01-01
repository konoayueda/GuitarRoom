"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Check, Crop, LoaderCircle, ScanLine, RotateCcw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import type { ScoreCanvasHandle } from "./score-canvas";
import type { Arrangement } from "@/lib/arrangement";
import type { RecognitionDraft, RecognitionRect } from "@/lib/recognition";
import { mergeRecognitions } from "@/lib/recognition-batch";
import { detectTabLines } from "@/lib/tab-lines";
import { recognizeTab } from "@/lib/tab-recognizer";

type Candidate = {
  rect: RecognitionRect;
  line: number;
  selected: boolean;
  preview: string;
  result?: RecognitionDraft;
  error?: string;
};
type Props = {
  canvasRef: RefObject<ScoreCanvasHandle | null>;
  pageId: string;
  pageNumber: number;
  rotation: number;
  meter: Arrangement["meter"];
  previous?: RecognitionDraft;
  onDone: (draft: RecognitionDraft) => void;
  onClose: () => void;
  onCrop: () => void;
};

function thumbnail(page: HTMLCanvasElement, rect: RecognitionRect) {
  const canvas = document.createElement("canvas");
  const w = rect.w * page.width, h = rect.h * page.height;
  canvas.width = Math.min(1180, Math.ceil(w));
  canvas.height = Math.max(1, Math.ceil(h * canvas.width / w));
  canvas.getContext("2d")!.drawImage(page, rect.x * page.width, rect.y * page.height,
    w, h, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

export default function PageRecognition({
  canvasRef, pageId, pageNumber, rotation, meter, previous, onDone, onClose, onCrop,
}: Props) {
  const [rows, setRows] = useState<Candidate[]>([]);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<{ text: string; value: number; line?: number } | null>({
    text: "正在查找本页的六线谱…", value: 0,
  });
  const active = useRef<AbortController | null>(null);
  const selected = rows.filter(r => r.selected);
  const pending = selected.filter(r => !r.result);
  const count = selected.reduce((sum, r) => sum + (r.result?.bars.length ?? 0), 0);
  const priorCount = previous?.bars.length ?? 0;
  const over = count + priorCount > 32;
  useEffect(() => {
    const job = new AbortController();
    active.current = job;
    async function detect() {
      try {
        const sheet = canvasRef.current;
        if (!sheet) throw new Error("请等原谱显示后重试。");
        const page = await sheet.capture({ x: 0, y: 0, w: 1, h: 1 }, job.signal);
        job.signal.throwIfAborted();
        const image = page.getContext("2d")!.getImageData(0, 0, page.width, page.height);
        const lines = detectTabLines(image);
        if (!lines.length) throw new Error("没有找到清晰的六条平行弦线。请检查页面方向，或框选一行完整小节。");
        setRows(lines.map((rect, i) => ({
          rect, line: i + 1, selected: i < 8, preview: thumbnail(page, rect),
        })));
      } catch (e) {
        if (!job.signal.aborted) setError(e instanceof Error ? e.message : "未能读取当前页。");
      } finally {
        if (active.current === job) { active.current = null; setProgress(null); }
      }
    }
    void detect();
    return () => { active.current?.abort(); active.current = null; };
  }, [canvasRef]);

  function abort() {
    active.current?.abort();
    active.current = null;
    setProgress(null);
  }
  async function readRows() {
    const sheet = canvasRef.current;
    if (!sheet || active.current || !pending.length) return;
    const job = new AbortController();
    active.current = job;
    setError("");
    for (const [i, row] of pending.entries()) {
      function update(text: string, fraction: number) {
        if (!job.signal.aborted) setProgress({
          text: "第 " + row.line + " 行 · " + text, line: row.line, value: (i + fraction) / pending.length,
        });
      }
      function replace(change: Partial<Candidate>) {
        if (!job.signal.aborted) setRows(old => old.map(item =>
          item.line === row.line ? { ...item, ...change } : item));
      }
      try {
        update("正在提取高清原图…", 0);
        const canvas = await sheet.capture(row.rect, job.signal);
        job.signal.throwIfAborted();
        const data = await recognizeTab(canvas, meter, job.signal, update);
        job.signal.throwIfAborted();
        replace({ error: undefined, result: {
          id: crypto.randomUUID(), pageId, pageNumber, rotation, line: row.line, rect: row.rect,
          width: canvas.width, height: canvas.height, image: canvas.toDataURL("image/png"),
          meter, ...data,
        } });
      } catch (e) {
        if (job.signal.aborted) return;
        replace({ error: e instanceof Error ? e.message : "未读出，请改用框选。" });
      }
    }
    if (active.current === job) { active.current = null; setProgress(null); }
  }
  function accept() {
    if (pending.length || over || !count) return;
    try { onDone(mergeRecognitions(selected.map(r => r.result!), previous)); }
    catch (e) { setError(e instanceof Error ? e.message : "无法合并选中的小节。"); }
  }
  function leave(crop: boolean) {
    if (rows.some(r => r.result) && !window.confirm("离开会清除本次扫描结果，已进入校对的草稿会保留。确定离开吗？")) return;
    abort();
    if (crop) onCrop();
    else onClose();
  }
  return <Dialog open onOpenChange={open => { if (!open) leave(false); }}>
    <DialogContent className="page-scan">
      <DialogHeader>
        <DialogTitle><ScanLine size={19}/> 整页识别</DialogTitle>
        <DialogDescription>第 {pageNumber} 页 · {meter} · 按从上到下的顺序读取选中谱行。仅在本机处理。</DialogDescription>
      </DialogHeader>
      {rows.length > 0 && <div className="scan-count">
        <strong>找到 {rows.length} 行</strong><span>已选 {selected.length} 行</span>
        <button type="button" disabled={!!progress} onClick={() => setRows(rows.map(r => ({
          ...r, selected: selected.length !== rows.length,
        })))}>{selected.length === rows.length ? "取消全选" : "全选"}</button>
      </div>}
      {!!rows.length && <div className="scan-list" aria-label="本页谱行">
        {rows.map(row => <label key={row.line} className={row.selected ? "picked" : ""}>
          <input type="checkbox" aria-label={"选择第 " + row.line + " 行"} checked={row.selected}
            disabled={!!progress}
            onChange={() => setRows(rows.map(r => r.line === row.line ? { ...r, selected: !r.selected } : r))}/>
          <span className="scan-index">第 {row.line} 行</span>
          {row.result ? <strong><Check size={14}/>{row.result.bars.length} 小节 · {row.result.bars.reduce((n,b) => n+b.notes.length,0)} 个音符</strong>
            : row.line === progress?.line ? <strong><LoaderCircle className="spin" size={14}/>识别中</strong>
            : <span className="scan-status">{row.error ? "未读出" : row.selected ? "待识别" : "已跳过"}</span>}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt={"原谱第 " + row.line + " 行"} src={row.preview}/>
          {row.error && <small>{row.error}</small>}
        </label>)}
      </div>}
      {progress && <div className="scan-progress" role="status">
        <span>{progress.text}</span><progress max={1} value={progress.value}/>
      </div>}
      {error && <p role="alert" className="scan-warning">{error}</p>}
      {rows.length > 0 && !progress && <p className={over || pending.some(r => r.error) ? "scan-warning" : "scan-explain"} role="status">
        {over ? "已超出每段 32 小节的上限，请减少选中行。" :
          pending.some(r => r.error) ? "请重试，或取消勾选未读出的行。已读出的结果会保留。" :
          pending.length ? "检查预览，取消勾选不完整的行。每行最多 8 小节，每段最多 32 小节。" :
          count ? "已选 " + count + " 小节，将逐小节对照原图，不会直接修改编排。" : "请勾选要识别的谱行。"}
        {previous && " 本次会接在已有的 " + priorCount + " 小节草稿之后。"}
      </p>}
      <footer>
        <button type="button" className="button secondary-button" disabled={!!progress} onClick={() => leave(true)}>
          <Crop size={15}/>手动框选
        </button>
        {progress ? <button type="button" className="button secondary-button" onClick={rows.length ? abort : () => leave(false)}>取消识别</button>
          : !!rows.length && <button type="button" className="button primary" disabled={!selected.length || over}
            onClick={() => pending.length ? void readRows() : accept()}>
            {pending.length ? pending.some(r => r.error) ? <><RotateCcw size={15}/>重试未完成行</> :
              <>识别选中 {pending.length} 行</> : <>进入校对{count ? " · " + count + " 小节" : ""}</>}
          </button>}
      </footer>
    </DialogContent>
  </Dialog>;
}
