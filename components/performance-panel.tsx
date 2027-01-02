"use client";

import { useMemo, useState } from "react";
import { Check, ChevronRight, CircleHelp, Trash2 } from "lucide-react";
import { beatLabel } from "@/lib/arrangement";
import { TUNING } from "@/lib/chords";
import { noteName } from "@/lib/pitch";
import { beatName } from "@/lib/right-hand";
import { durationLabel } from "@/lib/training-journal";
import { clearPerformances, readPerformances } from "@/lib/performance-history";
import { durationMs, type PerformancePiece, type TakePosition } from "@/lib/performance-take";
import type { PerformanceResult, PerformanceRow, ScoreTarget } from "@/lib/performance-score";

function describeTargets(piece: PerformancePiece, targets: ScoreTarget[]) {
  let eventIndex = 0;
  return targets.map(target => {
    while (eventIndex + 1 < piece.plan.events.length &&
      piece.plan.events[eventIndex].endTick <= target.tick) eventIndex++;
    const event = piece.plan.events[eventIndex];
    const bar = event.bar;
    const beat = beatLabel(target.tick - bar.startTick, piece.music.meter);
    const beatMark = beatName(target.tick - bar.startTick, piece.music.meter === "6/8" ? 12 : 24, piece.music.meter);
    const string = target.strings[0];
    const fret = target.midi !== undefined ? target.midi - TUNING[6 - string] - piece.capo : undefined;
    const name = target.midi !== undefined ? noteName(target.midi) :
      target.kind === "mute" ? "切音" : event.event.chord?.name || "多弦";
    const action = target.kind === "mute" ? "止音拍弦" :
      target.harmonicFret ? string + " 弦 · " + target.harmonicFret + " 品泛音" :
      target.legatoStrings ? "拨 " + target.strings.join("、") + " 弦" :
      fret !== undefined ? string + " 弦 · " + (fret === 0 ? "空弦" : fret + " 品") :
      event.event.stroke === "down" ? "↓ 下扫" : event.event.stroke === "up" ? "↑ 上扫" : "同拨";
    return { name, action, beat, beatMark, bar: target.bar, pass: bar.sectionRepeat > 1 ? bar.sectionPass : undefined };
  });
}
type Cue = ReturnType<typeof describeTargets>[number];

export function ScorePrompt({ piece, targets, position }: {
  piece: PerformancePiece; targets: ScoreTarget[]; position?: TakePosition;
}) {
  const cues = useMemo(() => describeTargets(piece, targets), [piece, targets]);
  const index = position?.current ?? 0;
  const total = durationMs(piece);
  const elapsed = position?.elapsed ?? 0;
  const progress = Math.max(0, Math.min(1, elapsed / total));
  const current = cues[index];
  const wait = (targets[index]?.ms ?? 0) - elapsed;
  const start = Math.max(0, Math.min(index - 1, cues.length - 5));
  if (!current) return <p className="listen-alert" role="status">这段编排没有可评分的吉他起音。请选择其他小节，或到「写谱」补充拨弦。</p>;
  const before = position && elapsed < 0;
  const title = before ? position.remaining ? "预备 " + position.remaining + " 拍" : "准备开始" :
    elapsed >= total ? "正在结算" : wait > 0 ? "等待首音" : position ? "正在演奏" : "起始动作";
  return <section className="take-panel" aria-label="演奏提示" data-active={!!position}>
    <div className="listen-line take-summary">
      <strong>{piece.label}</strong><span>{piece.music.meter} · {piece.bpm} BPM · {durationLabel(total)}</span>
    </div>
    <div className="take-prompt">
      <div className="listen-line">
        <b>{title}</b>
        {position && position.count ? <div className="take-pulses" aria-label={"第 " + position.beat + " 拍"}>
          {Array.from({length: position.count}, (_, i) => <i key={i} data-beat={position.beat === i + 1}/>)}
        </div> : <span>共 {targets.length} 次起音</span>}
      </div>
      <div className="take-center">
        <strong>{current.name}</strong>
        <div><span>第 {current.bar} 小节 · {current.beat}
          {current.pass !== undefined && " · 第 " + current.pass + " 遍"}</span>
          <b>{current.action}</b></div>
      </div>
      <div className="take-lane" data-count={Math.min(5, cues.length)}>
        {cues.slice(start, start + 5).map((cue, i) => <div key={start + i}
          data-current={start + i === index} data-past={start + i < index}>
          <small>{cue.beatMark}</small><strong>{cue.name}</strong><span>{cue.action}</span>
        </div>)}
      </div>
      {position && <>
        <progress value={progress} max={1} aria-label="本遍进度"/>
        <div className="listen-line take-elapsed"><span>检测到 {position.played} 次拨弦</span>
          <span>{Math.floor(progress * 100)}% · {durationLabel(total)}</span></div>
      </>}
    </div>
  </section>;
}

const signed = (v: number) => (Math.round(v) > 0 ? "+" : "") + Math.round(v);
const timing = { onTime: "准拍", early: "偏早", late: "偏晚", miss: "漏弹" };

function Detail({ row, cue, index }: { row: PerformanceRow; cue: Cue; index: number }) {
  const good = row.timing === "onTime" && (row.pitch === "correct" || row.pitch === "skip");
  return <li data-good={good}>
    <span>{index + 1}</span>
    <div><strong>{cue.name} · {cue.action}</strong><small>第 {cue.bar} 小节 · {cue.beat}
      {cue.pass !== undefined && " · 第 " + cue.pass + " 遍"}</small></div>
    <div>
      <b>{timing[row.timing]}{row.offsetMs !== undefined && " " + signed(row.offsetMs) + " ms"}</b>
      <small>{row.pitch === "unknown" ? "音高不清" : row.cents !== undefined ?
        (row.pitch === "wrong" ? "错音 " : "实测 ") + noteName(row.target.midi! + row.cents / 100) + " · " + signed(row.cents) + " 音分" :
        row.timing === "miss" ? "未匹配起音" : "只评节奏"}</small>
    </div>
  </li>;
}

function feedback(r: PerformanceResult) {
  if (r.total === null) return "未检测到有效拨弦，本次不计分。确认输入电平有变化后再试。";
  if (r.matched === 0) return "没有起音落在目标附近。先跟着预备拍数拍，检查设备是否有明显延迟。";
  if (r.pitchUnknown && r.pitchUnknown >= r.pitchExpected / 3)
    return "有些单音的音高不清。可以降低速度，轻按其余弦止音，让每个音多响一会儿。";
  if (r.extra > r.expected / 4) return "检测到较多额外起音。请使用耳机，注意休止时的碰弦和环境声。";
  if (r.missed > r.expected / 5) return "先把漏弹较多的小节单独选出来，降低跟练速度，再试一遍。";
  if (r.pitchWrong) return "对照下方的音名和弦品，先用调音器检查空弦，再慢练音高偏差较大的地方。";
  if (r.early > r.late) return "有些音抢拍了。右手先保持均匀摆动，等到拍点再触弦。";
  if (r.late) return "有些音稍晚。提前准备左手指型，留意设备输入延迟。";
  if (r.missed || r.extra) return "跟随拍点再练一遍，留意漏弹和多余的拨弦。";
  return "拍点很稳，可以小幅提高速度，或扩大练习范围。";
}

export function PerformanceReport({ piece, result, a4, latency }: {
  piece: PerformancePiece; result: PerformanceResult; a4: number; latency: number;
}) {
  const [issues, setIssues] = useState(false);
  const [limit, setLimit] = useState(20);
  const cues = useMemo(() => describeTargets(piece, result.rows.map(r => r.target)), [piece, result]);
  const bad = (r: PerformanceRow) => r.timing !== "onTime" || r.pitch === "unknown" || r.pitch === "wrong";
  const rows = result.rows.flatMap((row, index) => !issues || bad(row) ? [{ row, index }] : []);
  return <section className="take-report" aria-label="本次评分">
    <div className="listen-line take-summary"><strong>{piece.label}</strong><span>{piece.bpm} BPM · A4 {a4} Hz · 补偿 {latency} ms</span></div>
    <div className="take-scores">
      <div><strong>{result.total ?? "—"}</strong>综合分</div>
      <div><strong>{result.rhythm ?? "—"}</strong>节奏分</div>
      <div><strong>{result.pitch ?? "—"}</strong>{result.pitchExpected ? "单音音高分" : "仅评节奏"}</div>
    </div>
    <p className="take-advice">{feedback(result)}</p>
    {result.total !== null && <>
      <div className="take-stats">
        <span>准拍 {result.onTime} / {result.expected}</span><span>偏早 {result.early}</span>
        <span>偏晚 {result.late}</span><span>漏弹 {result.missed}</span><span>多弹 {result.extra}</span>
      </div>
      <p className="listen-muted">{result.pitchExpected > 0 &&
        "音高正确 " + result.pitchCorrect + " / " + result.pitchExpected + "，音高不清 " + result.pitchUnknown + " 次。"}
        {result.meanOffsetMs !== null && "匹配起音平均偏差 " + signed(result.meanOffsetMs) + " ms。"}</p>
      <div className="listen-line take-details">
        <strong>逐音明细</strong>
        <button type="button" aria-pressed={issues} onClick={() => { setIssues(!issues); setLimit(20); }}>
          {issues && <Check size={14}/>}只看待改进
        </button>
      </div>
      <ol>{rows.slice(0, limit).map(({ row, index }) =>
        <Detail key={index} row={row} index={index} cue={cues[index]}/>)}</ol>
      {!rows.length && <p className="listen-muted">目标起音都已达标。额外拨弦只计入多弹次数。</p>}
      {rows.length > limit && <button className="listen-more" type="button" onClick={() => setLimit(limit+20)}>
        显示更多 <ChevronRight size={15}/>
      </button>}
    </>}
    <ScoringRules/>
  </section>;
}

export function ScoringRules() {
  return <details className="take-rules">
    <summary><CircleHelp size={15}/>评分怎么算</summary>
    <p>每个单音按节奏 60%、音高 40% 计分。与目标实音相差不超过 50 音分得音高分，音高不清不得这部分分。扫弦、同拨和切音只评起音时机。击弦、勾弦和滑音的目标音无需重拨，同拍另有拨弦时只评节奏。</p>
    <p>每个目标只匹配一次拨弦。容差最多为前后各 150 毫秒，密集音符会缩短到相邻间隔的一半。各侧容差内最靠近拍点的三分之一算准拍，其余逐渐扣分。漏弹计零分，多弹增加总次数。</p>
    <p>音高分按正确单音数除以目标单音数计算。休止和连音延续无需重拨。快速连拨、其他弦的共振、环境声及设备延迟都可能影响结果，建议先慢练。</p>
  </details>;
}

export function PerformanceHistory({ scoreId }: { scoreId: string }) {
  const [{ entries, issue }, setHistory] = useState(() => {
    let damaged = false;
    try {
      const entries = readPerformances(scoreId, () => { damaged = true; });
      return { entries, issue: damaged ? "damaged" : "" };
    } catch (error) {
      return { entries: [], issue: error instanceof DOMException ? "blocked" : "damaged" };
    }
  });
  const [error, setError] = useState(false);
  if (issue === "blocked") return <p className="listen-alert">评分记录暂时无法读取，请检查浏览器存储权限。</p>;
  return <section className="take-history" aria-label="本曲评分记录">
    <p className="listen-muted">当前浏览器每曲保留最近 50 次评分摘要。逐音明细只供当次查看，个人备份可勾选保存评分摘要，分享时始终排除。</p>
    {issue && <p className="listen-alert" role="alert">本曲评分记录格式异常，仅显示可读取的成绩。为保护原数据，已暂停写入。可先在练习中心导出 CSV，清空本曲评分后再记录。</p>}
    {!issue && !entries.length && <p className="listen-empty">本曲还没有评分。完成一遍演奏后，可在这里回顾成绩。</p>}
    {entries.map((r, i) => <article key={i}>
      <b>{r.total}</b>
      <div><strong>{r.label} · {r.bpm} BPM</strong>
        <small>{new Date(r.at).toLocaleString("zh-CN", {month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})}
          {r.ms && " · " + durationLabel(r.ms)}</small></div>
      <div>节奏 {r.rhythm}{r.pitch !== null && " · 音高 " + r.pitch}
        <small>准拍 {r.onTime}/{r.expected} · 漏 {r.missed} · 多 {r.extra}</small></div>
    </article>)}
    {(issue || entries.length > 0) && <button type="button" className="listen-more" onClick={() => {
      if (!window.confirm("清空本曲在当前浏览器中的所有演奏评分和对应练习时长？此操作无法撤销。")) return;
      setError(false);
      if (clearPerformances(scoreId)) setHistory({ entries: [], issue: "" });
      else setError(true);
    }}><Trash2 size={15}/>清空本曲评分</button>}
    {error && <p className="listen-alert">清空失败，请检查浏览器存储权限。</p>}
  </section>;
}
