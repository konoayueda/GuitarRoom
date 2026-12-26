"use client";

import { useLayoutEffect, useState } from "react";
import { Bookmark, Check, ChevronRight, Pencil, RefreshCw, Trash2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "./ui/dialog";
import {
  matchingSegment, practiceSegmentSchema, segmentProblem, spanLabel,
  type PracticeSegment, type PracticeSpan, type SaveSegments,
} from "@/lib/practice-segments";
import type { Score } from "@/lib/models";

type Action = { kind: "rename" | "delete" | "replace"; id: string };
type Props = {
  score: Score;
  mode: PracticeSpan["mode"] | "all";
  span?: PracticeSpan;
  disabled?: boolean;
  hasArrangementDraft?: boolean;
  preferredId?: string;
  hint?: string;
  onOpen?: () => void;
  onApply: (segment: PracticeSegment) => void;
  onSave: SaveSegments;
};

function settings(span: PracticeSpan) {
  const repeat = span.loop ? "循环" : "不循环";
  if (span.mode === "score") {
    const delay = span.delay === "0" ? "立即开始" : "倒数 " + span.delay + " 秒";
    return [span.speed + " px/s", span.zoom === "100" ? "适合宽度" : span.zoom + "%", delay, repeat].join(" · ");
  }
  const part = { both: "合奏", guitar: "吉他", vocal: "唱音" }[span.part];
  const lead = span.countIn ? "预备 " + span.countIn + " 小节" : "无预备拍";
  return [span.rate === 1 ? "原速" : span.rate + "×", part, lead, repeat].join(" · ");
}

export default function PracticeSegments({
  score, mode, span, hint, disabled, hasArrangementDraft, onApply, onSave, onOpen, preferredId,
}: Props) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [action, setAction] = useState<Action>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const all = score.practiceSegments ?? [];
  const library = mode === "all";
  const items = library ? all : all.filter(s => s.mode === mode);
  const current = matchingSegment(score, span, preferredId);
  const selected = items.find(s => s.id === action?.id);
  const title = library ? score.title + "的练习段" : mode === "score" ? "原谱练习段" : "编排练习段";

  // The performance reader is itself a dialog. Catch Escape as soon as
  // this nested panel mounts, before Radix registers its topmost layer.
  useLayoutEffect(() => {
    if (!open || mode !== "score") return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (event.isComposing || saving) return;
      event.preventDefault();
      setOpen(false);
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [open, mode, saving]);

  function edit(next?: Action) {
    setAction(next);
    setError("");
    setMessage("");
    setName(next?.kind === "rename" ? items.find(s => s.id === next.id)?.name ?? "" : "");
  }
  async function save() {
    if (saving) return;
    const trimmed = name.trim();
    const kind = action?.kind;
    if (!kind || kind === "rename") {
      if (!trimmed) return setError("请输入练习段名称。");
      if (all.some(s => s.id !== action?.id && s.name.toLowerCase() === trimmed.toLowerCase()))
        return setError("这份曲谱里已有同名练习段，请换个名称。");
    }
    if (!kind && all.length >= 100) return setError("每份谱最多 100 个练习段，请先整理列表。");
    if (action && !selected) return setError("练习段已变动，请重新选择。");
    if (!kind || kind === "replace") {
      if (!span) return setError(hint ?? "请先选择练习范围。");
      const problem = segmentProblem(score, span);
      if (problem) return setError(problem);
    }
    setError("");
    setMessage("");
    setSaving(true);
    try {
      let next: PracticeSegment[];
      if (kind === "delete") {
        next = all.filter(s => s.id !== action?.id);
      } else {
        const parsed = practiceSegmentSchema.safeParse({
          ...(kind === "rename" ? selected : span),
          name: kind === "replace" ? selected?.name : trimmed,
          id: selected?.id ?? crypto.randomUUID(),
        });
        if (!parsed.success) return setError("练习设置有误，请重新选择范围。");
        next = selected
          ? all.map(s => s.id === selected.id ? parsed.data : s)
          : [parsed.data, ...all];
      }
      await onSave(next);
      edit();
      setMessage(kind === "delete" ? "已删除练习段" : kind === "rename" ? "已重命名"
        : kind === "replace" ? "已更新练习范围与设置" : "已保存「" + trimmed + "」");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存失败，请重试。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="segment-manager">
      <Dialog open={open} onOpenChange={next => {
        if (saving) return;
        if (next) { edit(); onOpen?.(); }
        setOpen(next);
      }}>
        <DialogTrigger asChild>
          <button type="button" className="segment-trigger" disabled={disabled}
            aria-label={library ? "打开" + score.title + "的练习段" : "练习段"}
            title={disabled && hint ? hint : current ? "当前练习段 · " + current.name : title}>
            <Bookmark size={16} fill={current ? "currentColor" : "none"} />
            {library ? items.length + " 段" : "练习段"}
          </button>
        </DialogTrigger>
        {open && (
          <DialogContent data-segment-dialog="" className="segment-dialog"
            onOpenAutoFocus={event => {
              event.preventDefault();
              if (event.target instanceof HTMLElement) event.target.focus();
            }}>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>
                {library ? "选择练习段，回到原谱或编排。打开后手动开始练习。"
                  : "练习段保存在这份曲谱中，随个人备份迁移。"}
              </DialogDescription>
            </DialogHeader>
            {(action || (!library && span)) && (
              <form className="segment-form" onSubmit={event => { event.preventDefault(); void save(); }}>
                {action ? (
                  <>
                    <strong>{action.kind === "delete" ? "删除「" + selected?.name + "」？"
                      : action.kind === "replace" ? "更新「" + selected?.name + "」？" : "重命名练习段"}</strong>
                    {action.kind === "delete" && <small>只删除练习段，原谱和编排都会保留。</small>}
                    {action.kind === "replace" && span &&
                      <small>将原设置替换成 {spanLabel(score, span)} · {settings(span)}</small>}
                  </>
                ) : span && (
                  <>
                    <strong>{current ? "当前 · " + current.name : "当前选段"}　{spanLabel(score, span)}</strong>
                    <small>{settings(span)}</small>
                  </>
                )}
                <div className="segment-submit">
                  {(!action || action.kind === "rename") && (
                    <input aria-label="练习段名称" value={name} maxLength={40}
                      disabled={saving} autoFocus={action?.kind === "rename"}
                      placeholder={mode === "score" ? "例如，副歌前的过门" : "例如，主歌换指"}
                      onChange={event => { setName(event.target.value); setError(""); setMessage(""); }} />
                  )}
                  {action && <button type="button" className="button secondary-button"
                    disabled={saving} onClick={() => edit()}>取消</button>}
                  <button className="button primary" type="submit" disabled={saving}>
                    {saving ? "保存中…" : action?.kind === "delete" ? "确认删除"
                      : action?.kind === "replace" ? "确认更新" : action ? "确认改名" : "保存练习段"}
                  </button>
                </div>
              </form>
            )}
            {!action && !library && !span && <p className="segment-hint">{hint}</p>}
            {error && <p role="alert" className="form-error">{error}</p>}
            {message && <p role="status" className="segment-feedback"><Check size={15} />{message}</p>}
            <h3>已保存 <span>{items.length}</span></h3>
            <div className="segment-items">
              {!items.length && <p>还没有保存练习段</p>}
              {items.map(item => {
                const problem = hasArrangementDraft && item.mode === "read"
                  ? "请先保存或处理这份谱的编排草稿。" : segmentProblem(score, item);
                return (
                  <div className="segment-row" key={item.id} data-current={current?.id === item.id}>
                    <button className="segment-apply" type="button" aria-label={"载入练习段" + item.name}
                      disabled={saving || !!problem || !!action}
                      onClick={() => { setOpen(false); onApply(item); }}>
                      <span className="segment-name">{library && <em>{item.mode === "read" ? "跟练" : "原谱"}</em>}
                        <strong>{item.name}</strong>
                      </span>
                      {problem ? <span className="segment-problem">{problem}</span> : (
                        <>
                          <span>{spanLabel(score, item)} · {settings(item)}</span>
                          <ChevronRight size={17} />
                        </>
                      )}
                    </button>
                    <div className="segment-tools">
                      {!library && span && current?.id !== item.id &&
                        <button type="button" disabled={saving} title="用当前选段更新"
                          aria-label={"更新练习段" + item.name} onClick={() => edit({kind:"replace", id:item.id})}>
                          <RefreshCw size={15} />
                        </button>}
                      <button type="button" disabled={saving} title="重命名"
                        aria-label={"重命名练习段" + item.name} onClick={() => edit({kind:"rename", id:item.id})}>
                        <Pencil size={15} />
                      </button>
                      <button type="button" disabled={saving} title="删除练习段"
                        aria-label={"删除练习段" + item.name} onClick={() => edit({kind:"delete", id:item.id})}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
