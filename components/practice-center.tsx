"use client";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, ArrowUpRight, Archive, CalendarDays, ChevronDown, Download, NotebookPen, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import type { Score } from "@/lib/models";
import { ratingNames } from "@/lib/training-journal";
import { practiceDuration } from "@/lib/practice-entry";
import { readDailyGoal } from "@/lib/practice-goal";
import {
  filterPractice, practiceByScore, practiceCsv, practiceDay, practiceNames, practiceTotals, readPracticeEvents,
  shiftDay, type PracticeEvent, type PracticeKind,
} from "@/lib/practice-stats";
import { SidebarTrigger } from "./ui/sidebar";
import { downloadBlob } from "./room-controls";
import PracticeEntryDialog, { type PracticeDialog } from "./practice-entry-dialog";
import PracticeOverview from "./practice-overview";
import PracticeStorageDialog from "./practice-storage-dialog";

function Summary({ event }: { event: PracticeEvent }) {
  const { bpm, startBpm, loops, assessment, note, rating, label, kind } = event;
  const tempo = bpm && (startBpm && startBpm !== bpm ? startBpm + " → " : "") + bpm + " BPM";
  const details = [
    kind !== "manual" && label, tempo, loops !== undefined && loops + " 遍", rating && "自评" + ratingNames[rating], note,
  ].filter(Boolean).join(" · ");
  return <div className="pc-copy">
    <strong>{event.title}</strong>
    {details && <p>{details}</p>}
    {assessment && <p>
      <b>{assessment.total} 分</b> · 节奏 {assessment.rhythm}
      {assessment.pitch !== null && " · 音高 " + assessment.pitch}
      {" · 准时 " + assessment.onTime + "/" + assessment.expected +
        " · 漏弹 " + assessment.missed + " · 多弹 " + assessment.extra}
    </p>}
  </div>;
}

function useHistory(scores: Score[]) {
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision(n => n + 1);
  const [today, setToday] = useState(() => practiceDay(Date.now()));
  useEffect(() => {
    function sync() {
      setToday(practiceDay(Date.now()));
      refresh();
    }
    // Reader cleanup can finish just after the first render on returning.
    const frame = requestAnimationFrame(sync);
    const timer = window.setInterval(() => setToday(practiceDay(Date.now())), 30000);
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(timer);
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
    };
  }, []);
  const data = useMemo(() => {
    const failures = new Set<string>();
    const events = readPracticeEvents(scores, id => failures.add(id));
    return { events, goal: readDailyGoal(), failures: [...failures], revision };
  }, [scores, revision]);
  return { ...data, today, refresh };
}

const pageSize = 15;
export default function PracticeCenter({ scores, loading, onOpen, onGuide, onBackup, busy }: {
  scores: Score[];
  loading: boolean;
  onOpen: (score: Score) => void;
  onGuide: () => void;
  onBackup: () => void;
  busy: boolean;
}) {
  const { events, today, goal, failures, refresh } = useHistory(scores);
  const [dialog, setDialog] = useState<PracticeDialog>();
  const [managing, setManaging] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [scoreId, setScoreId] = useState("");
  const [kind, setKind] = useState<PracticeKind | "">("");
  const [period, setPeriod] = useState("");
  const [day, setDay] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const selected = useMemo(() => filterPractice(events, {
    scoreId, kind: kind || undefined,
    from: day || (period ? shiftDay(today, 1 - Number(period)) : undefined),
    to: day || today,
  }), [scoreId, day, period, kind, events, today]);
  const totals = practiceTotals(selected);
  const groups = practiceByScore(selected);
  const byId = new Map(scores.map(score => [score.id, score]));
  const filtered = !!(day || period || scoreId || kind);
  function clearFilters() {
    setDay(""); setPeriod(""); setKind(""); setScoreId(""); setLimit(pageSize);
  }
  function pickDay(value: string) {
    clearFilters();
    setDay(value === day ? "" : value);
    setGrouped(false);
  }
  function exportCsv() {
    const csv = new Blob([practiceCsv(selected)], { type: "text/csv;charset=utf-8" });
    downloadBlob(csv, "弦间-练习明细-" + today + ".csv");
    toast.success("已导出 " + selected.length + " 条练习明细，含补记心得，请妥善保管");
  }
  function open(scoreId: string) {
    const score = byId.get(scoreId);
    if (score) onOpen(score);
  }
  return <div className="library-page pc-page">
    <header className="library-heading">
      <div className="library-title">
        <SidebarTrigger className="mobile-trigger" aria-label="打开导航" />
        <h1>练习中心</h1>
        <span>{Number(today.slice(5, 7))} 月 {Number(today.slice(8))} 日</span>
      </div>
      <button className="button primary" disabled={loading || !scores.length}
        onClick={() => setDialog({ type: "entry", scoreId: scoreId || events[0]?.scoreId || scores[0]?.id,
          day: day || today })}>
        <Plus size={17} />补记练习
      </button>
    </header>
    {failures.length > 0 && <p role="alert" className="form-error">有 {failures.length} 份曲谱的部分记录无法读取，统计和 CSV 可能不完整。请检查浏览器存储权限，或在「管理记录」中查看异常类别。</p>}
    <PracticeOverview events={events} today={today} goal={goal} selectedDay={day}
      editGoal={() => setDialog({ type: "goal", minutes: goal })} selectDay={pickDay} />
    <section className="pc-ledger" aria-label="练习记录" aria-busy={loading}>
      <div className="pc-head">
        <div className="pc-tabs" role="group" aria-label="统计方式">
          <button aria-pressed={!grouped} onClick={() => { setGrouped(false); setLimit(pageSize); }}>练习明细</button>
          <button aria-pressed={grouped} onClick={() => { setGrouped(true); setLimit(pageSize); }}>按曲谱</button>
        </div>
        <button className="pc-link" onClick={exportCsv} disabled={!selected.length}
          title="导出当前筛选下的全部练习明细，包含心得"><Download size={16} />导出 CSV</button>
      </div>
      <div className="pc-filter">
        <select aria-label="筛选曲谱" value={scoreId} onChange={e => { setScoreId(e.target.value); setLimit(pageSize); }}>
          <option value="">全部曲谱</option>
          {scores.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
        <select aria-label="筛选类型" value={kind} onChange={e => { setKind(e.target.value as PracticeKind | ""); setLimit(pageSize); }}>
          <option value="">全部类型</option>
          {Object.entries(practiceNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        <select aria-label="筛选日期" value={day ? "day" : period}
          onChange={e => {
            const value = e.target.value;
            setDay(value === "day" ? today : ""); setPeriod(value === "day" ? "" : value); setLimit(pageSize);
          }}>
          <option value="">全部日期</option>
          <option value="7">近 7 天</option>
          <option value="30">近 30 天</option>
          <option value="day">指定日期</option>
        </select>
        {day && <input aria-label="指定练习日期" type="date" min="1970-01-01" max={today} value={day}
          onChange={e => { if (e.target.value && e.target.value <= today) setDay(e.target.value); setLimit(pageSize); }} />}
        {filtered && <button className="pc-link" onClick={clearFilters}><X size={14} />清除筛选</button>}
      </div>
      <div className="pc-count" aria-live="polite">
        <span><CalendarDays size={15} />{groups.length} 首 · {totals.days} 天 · {totals.count} 次</span>
        <strong>{practiceDuration(totals.ms)}</strong>
      </div>
      {!selected.length && <div className="pc-empty">
        <NotebookPen size={27} />
        <h3>{loading ? "正在读取练习记录…" : filtered ? "没有符合条件的记录" : "从第一次跟练开始"}</h3>
        {!loading && (filtered ?
          <button className="pc-link" onClick={clearFilters}>查看全部记录 <ArrowRight size={16}/></button> :
          <><p>跟练、滚谱和专项练习会自动计时。自己练琴也可以手动补记。</p>
          <button className="pc-link" onClick={onGuide}>了解如何开始 <ArrowRight size={16}/></button></>)}
      </div>}
      {grouped ? groups.slice(0, limit).map(row =>
        <article className="pc-row pc-group" key={row.scoreId}>
          <div className="pc-copy">
            <strong>{row.title}</strong>
            <p>{row.count} 次 · {row.days} 天{row.loops > 0 && " · " + row.loops + " 遍"}
              {row.latestBpm !== undefined && " · 最近速度 " + row.latestBpm + " BPM"}
              {row.assessed > 0 && " · 最近 " + row.latestScore + " 分 · 最高 " + row.bestScore + " 分"}</p>
          </div>
          <strong className="pc-duration">{row.ms ? practiceDuration(row.ms) : "无时长"}</strong>
          <div className="pc-actions">
            <button className="pc-link" onClick={() => { setScoreId(row.scoreId); setGrouped(false); setLimit(pageSize); }}>明细</button>
            <button className="pc-link" onClick={() => open(row.scoreId)}>继续练习 <ArrowUpRight size={16}/></button>
          </div>
        </article>) :
        selected.slice(0, limit).map(event =>
          <article className="pc-row" key={event.scoreId + "/" + event.kind + "/" + event.id}>
            <time dateTime={event.day}>{event.day === today ? "今天" : event.day}
              {event.kind !== "manual" && <small>{new Date(event.at).toTimeString().slice(0, 5)}</small>}
            </time>
            <span className="pc-kind" data-kind={event.kind}>{practiceNames[event.kind]}</span>
            <Summary event={event} />
            <strong className="pc-duration">{event.ms ? practiceDuration(event.ms) : "无时长"}</strong>
            <div className="pc-actions">
              {event.kind === "manual" && <button title="修改补记" aria-label="修改补记"
                onClick={() => setDialog({ type: "entry", scoreId: event.scoreId, day: event.day, edit: event })}><Pencil size={15} /></button>}
              {["play", "scroll", "manual"].includes(event.kind) && <button title="删除记录" aria-label="删除记录"
                onClick={() => setDialog({ type: "remove", event })}><Trash2 size={15} /></button>}
              <button title="打开曲谱继续练习" aria-label={"继续练习" + event.title}
                onClick={() => open(event.scoreId)}><ArrowUpRight size={18} /></button>
            </div>
          </article>)}
      {(grouped ? groups : selected).length > limit &&
        <button className="pc-link pc-more" onClick={() => setLimit(limit + pageSize)}>显示更多<ChevronDown size={16}/></button>}
    </section>
    <footer className="pc-foot">
      <p>按练习结束时的本地日期统计。旧评分只计次数和天数。每曲保留最近 500 条日常记录、200 条专项与节奏记录、50 条评分。更换浏览器前，请在个人备份中勾选练习数据。</p>
      <button className="pc-link" disabled={busy || !scores.length} onClick={() => setManaging(true)}>管理记录</button>
      <button className="pc-link" disabled={busy} onClick={onBackup}><Archive size={16}/>导出备份</button>
    </footer>
    {managing && <PracticeStorageDialog scores={scores}
      initialId={scoreId || failures[0] || events[0]?.scoreId || scores[0].id}
      onClose={() => setManaging(false)} onClear={name => {
        setManaging(false);
        refresh();
        toast.success("已清空本曲的" + name + "记录");
      }}/>}
    {dialog && <PracticeEntryDialog scores={scores} dialog={dialog}
      onClose={() => setDialog(undefined)} onSaved={(message, entry) => {
        if (entry) {
          clearFilters();
          setGrouped(false);
          setDay(entry.day);
          setScoreId(entry.scoreId);
        }
        refresh();
        setDialog(undefined);
        toast.success(message);
      }}/>}
  </div>;
}
