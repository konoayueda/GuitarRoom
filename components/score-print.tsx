"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ImageDown, Printer, X } from "lucide-react";
import type { Arrangement } from "@/lib/arrangement";
import { techniqueLegend } from "@/lib/guitar-expression";
import { paginateScore, printArrangement, PRINT_PAPER_WIDTH } from "@/lib/score-print";
import ArrangementPreview from "./arrangement-preview";
import { downloadBlob } from "./room-controls";
import "./score-print.css";

type Props = {
  arrangement: Arrangement;
  title: string;
  capo: number;
  onClose: () => void;
};

export default function ScorePrint({ arrangement, title, capo, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const [sectionId, selectSection] = useState("");
  const [width, setWidth] = useState(1480);
  const [vocals, showVocals] = useState(true);
  const [lyrics, showLyrics] = useState(true);
  const [busy, setBusy] = useState(false);
  const music = useMemo(() => printArrangement(arrangement, lyrics), [arrangement, lyrics]);
  const bars = arrangement.sections.flatMap(section =>
    !sectionId || section.id === sectionId ? section.bars : []);
  const hasLyrics = bars.some(bar => bar.lyrics?.length);
  const hasExpression = bars.some(bar => bar.events.some(event =>
    event.notes?.some(note => note.technique || note.accent)));
  const hasVocals = bars.some(bar => bar.vocalNotes?.length);
  const printVocals = vocals && hasVocals;

  useEffect(() => {
    const modal = dialog.current!;
    const host = viewer.current!;
    modal.showModal();
    // Scale only the on-screen preview, never the notation or the output.
    const observer = new ResizeObserver(([entry]) => {
      host.style.setProperty("--sheet-zoom", String(Math.min(1, entry.contentRect.width / PRINT_PAPER_WIDTH)));
    });
    observer.observe(host);
    return () => {
      observer.disconnect();
      modal.close();
    };
  }, []);

  if (typeof document === "undefined") return null;
  return createPortal(
    <dialog className="score-print" aria-labelledby="print-score-title" ref={dialog}
      onCancel={e => { e.preventDefault(); onClose(); }}
      onKeyDown={e => e.stopPropagation()}>
      <div className="print-top">
        <h2 id="print-score-title"><Printer size={20}/>打印与导出</h2>
        <button type="button" aria-label="关闭打印预览" onClick={onClose}><X size={20}/></button>
      </div>
      <fieldset className="print-settings" disabled={busy} onChange={() => viewer.current?.scrollTo(0, 0)}>
        <label>打印范围
          <select value={sectionId} onChange={e => selectSection(e.target.value)}>
            <option value="">整份编排</option>
            {arrangement.sections.map((section, i) =>
              <option key={section.id} value={section.id}>{i + 1} · {section.label || "未命名段落"}</option>)}
          </select>
        </label>
        <label>谱面大小
          <select value={width} onChange={e => setWidth(Number(e.target.value))}>
            <option value={1480}>紧凑 · 最多 4 小节</option>
            <option value={1140}>标准 · 最多 3 小节</option>
            <option value={820}>大谱 · 最多 2 小节</option>
          </select>
        </label>
        <div className="print-parts">
          <label><input type="checkbox" disabled={!hasVocals} checked={printVocals}
            onChange={e => showVocals(e.target.checked)}/>唱音</label>
          <label><input type="checkbox" disabled={!hasLyrics} checked={lyrics && hasLyrics}
            onChange={e => showLyrics(e.target.checked)}/>歌词</label>
        </div>
      </fieldset>
      <ArrangementPreview arrangement={music} title={title} capo={capo}
        printLayout={{
          width, sectionId, vocals: printVocals,
          render: systems => {
            const pages = paginateScore(systems, width);
            const reduced = pages.some(page => page.some(row => row.shrink));
            return <>
              <div className="print-preview" ref={viewer} tabIndex={0} role="region" aria-label="A4 乐谱预览">
                {pages.map((rows, i) =>
                  <article key={i} className="tab-preview print-sheet" data-vocals={printVocals}
                    aria-label={"乐谱第 " + (i + 1) + " 页"}>
                    <div className="print-title">
                      <h3 style={{ fontSize: title.length <= 24 ? 26 : title.length <= 54 ? 21 : 15 }}>{title}</h3>
                      <p>
                        <span>{arrangement.meter}</span>
                        <span>♩ = {arrangement.bpm}</span>
                        <span>Capo {capo}</span>
                        {printVocals && <span>1 = {arrangement.vocalKey ?? "C"}</span>}
                      </p>
                    </div>
                    <div>
                      {rows.map(({ system, height, width: rowWidth }, j) => {
                        const section = music.sections[system.sectionIndex];
                        const heading = !j || system.sectionIndex !== rows[j - 1].system.sectionIndex;
                        const continuation = !j && i > 0 && pages[i - 1].at(-1)?.system.sectionIndex === system.sectionIndex;
                        return <figure key={system.firstBar} className="print-row" style={{ height }}>
                          <figcaption>
                            {heading && <strong>{section.label || "未命名段落"}{continuation && "（续）"}</strong>}
                            {heading && !continuation && section.repeat > 1 && <span>演奏 {section.repeat} 遍</span>}
                            <small>第 {system.firstBar}{system.lastBar !== system.firstBar && "–" + system.lastBar} 小节</small>
                          </figcaption>
                          <div inert style={{ width: rowWidth }}>{system.content}</div>
                        </figure>;
                      })}
                    </div>
                    <div className="print-bottom">
                      <span>{hasExpression ? techniqueLegend : "六线谱 · 顶线为 1 弦 · 品位相对变调夹"}</span>
                      <span>{i + 1} / {pages.length}</span>
                    </div>
                  </article>)}
              </div>
              <PrintActions key={[sectionId, width, printVocals, lyrics].join(":")}
                title={title} host={viewer} count={pages.length} bars={bars.length} reduced={reduced}
                busy={busy} setBusy={setBusy}/>
            </>;
          },
        }}/>
    </dialog>,
    document.body,
  );
}

function PrintActions({ title, host, count, bars, reduced, busy, setBusy }: {
  title: string;
  host: RefObject<HTMLDivElement | null>;
  count: number;
  bars: number;
  reduced: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [page, selectPage] = useState(0);
  const [status, setStatus] = useState("");
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);

  function print() {
    const previous = document.title;
    document.title = title;
    try { window.print(); }
    catch { setStatus("当前浏览器不支持打印，请使用系统浏览器打开。"); }
    finally { document.title = previous; }
  }
  async function exportPng() {
    if (job.current || !host.current) return;
    const sheets = Array.from(host.current.querySelectorAll<HTMLElement>(".print-sheet"));
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setStatus("正在生成图片…");
    try {
      const { exportScoreImages } = await import("@/lib/score-png");
      const result = await exportScoreImages(sheets, page, title, controller.signal, setStatus);
      if (controller.signal.aborted) return;
      downloadBlob(result.blob, result.name);
      setStatus("");
    } catch {
      if (!controller.signal.aborted) setStatus("图片导出失败，请尝试单页导出或打印。");
    } finally {
      job.current = null;
      if (host.current) setBusy(false);
    }
  }
  return <div className="print-actions">
    <div aria-live="polite">
      <strong>A4 纵向 · {bars} 小节 · 共 {count} 页</strong>
      <p>{status || ((reduced ? "密集谱行已缩小。" : "") + "打印时可选择「另存为 PDF」。")}</p>
    </div>
    <div className="print-outputs">
      {count > 1 && <select aria-label="PNG 导出页码" disabled={busy} value={page}
        onChange={e => {
          const n = Number(e.target.value);
          selectPage(n);
          if (n) host.current?.children[n - 1]?.scrollIntoView({ block: "start" });
        }}>
        <option value={0}>全部 · ZIP</option>
        {Array.from({ length: count }, (_, i) => <option key={i} value={i + 1}>第 {i + 1} 页</option>)}
      </select>}
      <button type="button" disabled={!count || busy} className="print-image" onClick={exportPng}>
        <ImageDown size={17}/>导出 PNG
      </button>
      <button type="button" disabled={!count || busy} onClick={print}><Printer size={17}/>打印 / PDF</button>
    </div>
  </div>;
}
