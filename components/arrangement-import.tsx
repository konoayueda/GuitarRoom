"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileJson, FileUp, X } from "lucide-react";
import { listBars, type Arrangement } from "@/lib/arrangement";
import { readArrangementFile, type ArrangementImportPreview } from "@/lib/arrangement-import";
import type { Score } from "@/lib/models";
import { segmentProblem } from "@/lib/practice-segments";
import "./arrangement-import.css";

type Props = {
  score: Score;
  current: Arrangement;
  onClose: () => void;
  onApply: (next: Arrangement) => void;
};

export default function ArrangementImport({ score, current, onClose, onApply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<ArrangementImportPreview>();
  const [error, setError] = useState("");
  const reading = !!fileName && !preview && !error;

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  async function choose(file: File) {
    const id = ++request.current;
    setFileName(file.name);
    setPreview(undefined);
    setError("");
    try {
      const next = await readArrangementFile(file);
      if (request.current === id && dialog.current?.open) setPreview(next);
    } catch (e) {
      if (request.current === id && dialog.current?.open) setError(e instanceof Error ? e.message : "文件读取失败，请重试。");
    }
  }

  if (typeof document === "undefined") return null;
  const count = listBars(current).length;
  const next = preview?.arrangement;
  const affected = next && score.practiceSegments?.filter(segment => segment.mode === "read" &&
    !segmentProblem(score, segment) && segmentProblem({ ...score, arrangement: next }, segment)).length;
  return createPortal(
    <dialog ref={dialog} className="arrangement-import" aria-labelledby="arr-import-title"
      onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); onClose(); }}>
      <header>
        <h2 id="arr-import-title"><FileJson size={21}/>导入编排 JSON</h2>
        <button type="button" aria-label="关闭编排导入" onClick={onClose}><X size={20}/></button>
      </header>
      <div className="arr-import-body">
        <label className="arr-import-file">
          <FileUp size={23}/>
          <span><strong>{fileName || "选择编排文件"}</strong>
            <small>{fileName ? "重新选择" : "使用「导出编排」生成的 JSON"} · 仅本机处理 · 最大 8 MB</small>
          </span>
          <input type="file" accept=".json,application/json" aria-label="选择编排 JSON 文件"
            onChange={e => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void choose(file);
            }}/>
        </label>
        {error && <p role="alert" className="arr-import-notice">{error}</p>}
        <div aria-live="polite" aria-busy={reading}>
          {reading && <p>正在校验编排…</p>}
          {preview && next && <section className="arr-import-preview" aria-label="编排预览">
            <h3>{preview.scoreTitle}</h3>
            <p>{next.meter} 拍　{next.bpm} BPM　Capo {preview.capo}　{next.sections.length} 段 · {listBars(next).length} 小节</p>
            <ol>
              {next.sections.map(section => <li key={section.id}>
                <span>{section.label}</span>
                <span>{section.bars.length} 小节 × {section.repeat} 遍</span>
              </li>)}
            </ol>
            {preview.capo !== score.capo && <p className="arr-import-notice">
              文件为 Capo {preview.capo}。沿用本谱 Capo {score.capo}，吉他实音会
              {score.capo > preview.capo ? "升高" : "降低"} {Math.abs(score.capo - preview.capo)} 个半音。
            </p>}
            {!!preview.removedPageLinks && <p>{preview.removedPageLinks} 个小节的原谱页定位不会导入。</p>}
            {!!affected && <p className="arr-import-notice">
              保存后有 {affected} 个已命名的练习段需要重新选择小节，原记录会保留。
            </p>}
          </section>}
        </div>
        <p className="arr-import-target">
          {count ? <>将替换《{score.title}》当前的 {count} 小节写谱草稿。</> :
            <>将编排放入《{score.title}》的写谱草稿。</>}
          可撤销，确认后请手动保存。原谱、笔记和曲谱信息不变。
        </p>
      </div>
      <footer>
        <button type="button" onClick={onClose}>取消</button>
        <button type="button" disabled={!next} onClick={() => next && onApply(next)}>替换写谱草稿</button>
      </footer>
    </dialog>,
    document.body,
  );
}
