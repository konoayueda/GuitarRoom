"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ChartNoAxesColumnIncreasing, Crosshair, Play, Star, X } from "lucide-react";
import { beatLabel, type Arrangement } from "@/lib/arrangement";
import type { TrainingPair } from "@/lib/training-analysis";
import { isTrainingTempo, type TrainingStats, type TrainingTempo } from "@/lib/training-tempo";
import {
  dailyTraining, durationLabel, ratingNames, readJournal, journalKey, suggestedStart,
  type TrainingRecord, type Rating,
} from "@/lib/training-journal";

type Rate = (record: TrainingRecord, rating: Rating) => void;
type Page = "today" | "all" | "history";
const pages = { today: "今日计划", all: "全部难点", history: "练习记录" };
const ratings = Object.keys(ratingNames) as Rating[];

export function Evaluation({ record, rate }: { record: TrainingRecord; rate: Rate }) {
  return <div role="group" aria-label="本次自评" className="train-ratings">
    {ratings.map(r => <button key={r} type="button" aria-pressed={record.rating === r}
      onClick={() => rate(record, r)}>{ratingNames[r]}</button>)}
  </div>;
}

export function TrainingStrip({ stats, tempo, last, rate, playing }: {
  stats: TrainingStats | null;
  tempo?: TrainingTempo;
  last?: TrainingRecord;
  rate: Rate;
  playing: boolean;
}) {
  if (playing && stats) {
    const rising = tempo && stats.bpm < tempo.targetBpm;
    return <div className="train-strip" aria-label="专项进度">
      <strong>{stats.bpm} BPM</strong>
      <span>完成 {stats.completedLoops} 遍</span>
      <time>{durationLabel(stats.elapsedMs)}</time>
      {tempo && <span className="train-upcoming">{rising
        ? "再练 " + (tempo.everyLoops - stats.completedLoops % tempo.everyLoops) +
          " 遍升至 " + Math.min(tempo.targetBpm, stats.bpm + tempo.stepBpm) + " BPM"
        : "已到目标速度"}</span>}
    </div>;
  }
  if (!last || playing) return null;
  return <div className="train-strip" aria-label="本次训练小结">
    <strong>{"rhythm" in last ? last.rhythm.name : last.from + " → " + last.to}</strong>
    <span>{durationLabel(last.ms)} · {last.loops} 遍 · {last.bpm} BPM</span>
    <Evaluation record={last} rate={rate} />
  </div>;
}

type Props = {
  scoreId: string;
  title: string;
  scope: string;
  bpm: number;
  meter: Arrangement["meter"];
  pairs: TrainingPair[];
  initialKey?: string;
  initialTempo?: TrainingTempo;
  rate: Rate;
  close: () => void;
  preview: (pair: TrainingPair) => void;
  start: (pair: TrainingPair, tempo?: TrainingTempo) => void;
};

function PairTitle({ pair }: { pair: TrainingPair }) {
  return <span className="train-chords">
    <b>{pair.from.chord.name}</b><ArrowRight size={17}/><b>{pair.to.chord.name}</b>
  </span>;
}

function Difficulty({ stars }: { stars: number }) {
  return <span role="img" aria-label={"预计难度 " + stars + " 星，共 5 星"} className="train-stars">
    {[1, 2, 3, 4, 5].map(i => <Star key={i} size={14} strokeWidth={1.5} fill={i <= stars ? "currentColor" : "none"} />)}
  </span>;
}

export function Journal({ records, rate }: { records: TrainingRecord[]; rate: Rate }) {
  const [limit, setLimit] = useState(12);
  return <section className="train-journal">
    <p>仅保存在此浏览器，每首曲谱最多 200 条。遍数和速度按完整循环统计，时长不含预备拍。</p>
    {records.length === 0 && <div className="train-empty">还没有专项记录。完成换指或节奏练习后，可在这里查看记录和自评。</div>}
    {records.slice(0, limit).map(r => <article key={r.id}>
      <div><strong>{"rhythm" in r ? r.rhythm.name : r.from + " → " + r.to}</strong>
        <span>{new Date(r.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
          {"rhythm" in r
            ? " · " + r.rhythm.meter + " · " + r.rhythm.chord + (r.rhythm.clickOnly ? " · 仅节拍" : "")
            : " · 第 " + r.fromBar + " → " + r.toBar + " 小节"}</span>
      </div>
      <div><b>{durationLabel(r.ms)} · {r.loops} 遍</b>
        <span>{r.progressive ? "渐进 " : "固定 "}{r.bpm !== r.startBpm && r.startBpm + " → "}{r.bpm} BPM</span>
      </div>
      <Evaluation record={r} rate={rate}/>
    </article>)}
    {records.length > limit && <button type="button" onClick={() => setLimit(limit + 12)}>查看更多记录</button>}
  </section>;
}

function TempoPreview({ tempo }: { tempo: TrainingTempo }) {
  const { startBpm, targetBpm, everyLoops, stepBpm } = tempo;
  const jumps = Math.ceil((targetBpm - startBpm) / stepBpm);
  if (!jumps) return <p>按 {startBpm} BPM 固定循环。</p>;
  const steps = jumps > 4 ? [0, 1, 2, -1, jumps] : Array.from({ length: jumps + 1 }, (_, i) => i);
  return <div className="train-tempo-map" aria-label="各阶段起始遍数与速度">
    {steps.map(i => i < 0 ? <span key={i}>…</span> : <div key={i}>
      <small>第 {1 + i * everyLoops} 遍</small>
      <b>{Math.min(startBpm + i * stepBpm, targetBpm)} <small>BPM</small></b>
    </div>)}
  </div>;
}

function TrainSetup({ pair, suggested, last, bpm, initialTempo, meter, preview, start }: {
  pair: TrainingPair;
  suggested: number;
  last?: TrainingRecord;
} & Pick<Props, "bpm" | "initialTempo" | "meter" | "preview" | "start">) {
  const [tempo, setTempo] = useState<TrainingTempo>(initialTempo ??
    { startBpm: suggested, targetBpm: bpm, everyLoops: 3, stepBpm: 5 });
  const valid = isTrainingTempo(tempo) && Number.isInteger(tempo.startBpm) &&
    Number.isInteger(tempo.targetBpm) && tempo.startBpm >= 30;
  function field(key: keyof TrainingTempo, label: string, min = 1, max = 20) {
    return <label>{label}<input type="number" inputMode="numeric" min={min} max={max} step={1}
      value={Number.isNaN(tempo[key]) ? "" : tempo[key]}
      onChange={e => setTempo({ ...tempo, [key]: e.target.valueAsNumber })} /></label>;
  }
  const location = (point: TrainingPair["from"]) => "第 " + point.event.bar.number + " 小节" +
    beatLabel(point.startTick - point.event.bar.startTick, meter);
  return <form className="train-setup" onSubmit={e => { e.preventDefault(); if (valid) start(pair, tempo); }}>
    <div className="train-overview">
      <div className="train-focus"><PairTitle pair={pair}/><Difficulty stars={pair.stars}/></div>
      <p>{location(pair.from)} → {location(pair.to)}{pair.wraps && " · 回绕"} · 出现 {pair.occurrences} 次</p>
      <ul>{pair.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
    </div>
    <div className="train-speed">
      <div><strong>渐进变速</strong><span>原速 {bpm} BPM</span></div>
      <div className="train-fields">
        {field("startBpm", "起速 BPM", 30, 240)}
        {field("targetBpm", "目标 BPM", 30, 240)}
        {field("everyLoops", "每练几遍")}
        {field("stepBpm", "加速 BPM")}
      </div>
      {!valid ? <p role="alert">速度应为 30–240 的整数，目标不低于起速。遍数与加速幅度为 1–20 的整数。</p> :
        <><TempoPreview tempo={tempo}/>
          <p>{last && "上次 " + last.bpm + " BPM" + (last.rating ? " · " + ratingNames[last.rating] : "") + "。"}
            建议起速 {suggested} BPM。{tempo.targetBpm > tempo.startBpm && "达到目标后保持该速度循环。"}</p></>}
    </div>
    <div className="train-actions">
      <button type="button" onClick={() => preview(pair)}><Crosshair size={16}/>谱面定位</button>
      <button type="submit" disabled={!valid}><Play size={15} fill="currentColor" />开始渐进练习</button>
    </div>
  </form>;
}

export default function TrainingRoom(props: Props) {
  const { scoreId, title, scope, bpm, pairs, close, initialKey } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const [records, setRecords] = useState(() => readJournal(scoreId));
  const [now, setNow] = useState(Date.now);
  const [page, setPage] = useState<Page>(initialKey ? "all" : "today");
  const [key, setKey] = useState(initialKey);
  const [limit, setLimit] = useState(() =>
    Math.max(30, pairs.findIndex(pair => pair.key === initialKey) + 1));
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const sync = (e: StorageEvent) => {
      if (e.key === journalKey(scoreId) || e.key === null) setRecords(readJournal(scoreId));
    };
    window.addEventListener("storage", sync);
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => {
      dialog.close();
      window.removeEventListener("storage", sync);
      clearInterval(timer);
    };
  }, [scoreId]);
  const daily = dailyTraining(pairs, records, bpm, now);
  const options = page === "today" ? daily.map(item => item.pair) : pairs;
  const selected = options.find(pair => pair.key === key) ??
    (page === "today" ? daily.find(item => item.done < item.goal)?.pair : undefined) ?? options[0];
  const latest = new Map<string, TrainingRecord>();
  for (const r of records) {
    if (!("rhythm" in r) && r.at <= now && (r.loops || r.rating) && !latest.has(r.key)) latest.set(r.key, r);
  }
  const complete = daily.filter(item => item.done >= item.goal).length;
  return <dialog className="training-room" ref={ref} aria-labelledby="train-title"
    onCancel={e => { e.preventDefault(); close(); }}>
    <header>
      <div><h2 id="train-title"><ChartNoAxesColumnIncreasing size={21}/>智能训练</h2>
        <p>{title} · {page === "history" ? "本曲全部专项" : scope}</p></div>
      <button type="button" aria-label="关闭智能训练" onClick={close}><X size={19}/></button>
    </header>
    <nav aria-label="训练视图">
      {(Object.keys(pages) as Page[]).map(view => <button type="button"
        key={view} aria-pressed={page === view} onClick={() => { setPage(view); setKey(undefined); }}>
        {pages[view]}
        {view === "all" && <span>{pairs.length}</span>}
      </button>)}
    </nav>
    {page === "history" ? <Journal records={records} rate={(record, rating) => {
      props.rate(record, rating);
      setRecords(readJournal(scoreId));
    }}/> : !selected ? <div className="train-empty">
      当前范围内没有可推荐的换指。请扩大选段，或在写谱中检查相邻的和弦、指号和拨弦。
    </div> : <div className="train-body">
      <section className="train-queue">
        <div className="train-progress">
          <strong>{page === "today" ? complete === daily.length ? "今日目标已完成" : "今日进度" : "按预计难度排序"}</strong>
          {page === "today" && <><progress aria-label="今日已完成组数" value={complete} max={daily.length}/><span>{complete} / {daily.length} 组</span></>}
        </div>
        <div className="train-list" data-daily={page === "today"}>
          {options.slice(0, limit).map((pair, i) => {
            const task = page === "today" ? daily[i] : undefined;
            const finished = task && task.done >= task.goal;
            return <button type="button" key={pair.key} aria-pressed={pair === selected} onClick={() => setKey(pair.key)}>
              <span>{finished ? <Check size={16}/> : String(i + 1).padStart(2, "0")}</span>
              <div title={pair.from.chord.name + " → " + pair.to.chord.name}><PairTitle pair={pair}/>
                {task ? <small><span>{task.reason} · </span>{task.done}/{task.goal} 遍</small> :
                  <small>第 {pair.from.event.bar.number} 小节 · {suggestedStart(pair, latest.get(pair.key), bpm)} BPM</small>}</div>
              <Difficulty stars={pair.stars}/>
            </button>;
          })}
          {options.length > limit && <button type="button" onClick={() => setLimit(limit + 30)}>显示更多难点</button>}
        </div>
        <p>{page === "today" ? "根据换指难度和以往的专项记录安排。练完一组，再回来选下一组。" :
          "同一组指型合并展示，优先定位节奏更紧的位置。星级仅供选练参考。"}</p>
      </section>
      <TrainSetup key={selected.key} {...props} pair={selected}
        initialTempo={initialKey === selected.key ? props.initialTempo : undefined}
        suggested={suggestedStart(selected, latest.get(selected.key), bpm)}
        last={latest.get(selected.key)} />
    </div>}
  </dialog>;
}
