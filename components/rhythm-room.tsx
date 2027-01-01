"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { History, ListMusic, PencilLine, Play, Save, Square, Trash2, X } from "lucide-react";
import { buildPlayback, type Arrangement } from "@/lib/arrangement";
import { CHORDS, type Chord } from "@/lib/chords";
import type { CountInBars } from "@/lib/count-in";
import { buildPickingOrder } from "@/lib/picking-order";
import { patternMusic, rhythmGrids, type RhythmPattern } from "@/lib/rhythm-pattern";
import { durationLabel, makeRecord, readJournal, saveRecord, type TrainingRecord, type Rating } from "@/lib/training-journal";
import { isTrainingTempo, type TrainingTempo } from "@/lib/training-tempo";
import { useRhythmPatterns } from "@/hooks/use-rhythm-patterns";
import { useArrangementPlayer } from "./arrangement-player";
import { scoreShapes } from "./chord-transition";
import { Evaluation, Journal } from "./training-room";
import RhythmGrid from "./rhythm-grid";
import { RhythmEditor } from "./rhythm-editor";
import ListeningRoom from "./listening-room";

type Props = {
  scoreId: string;
  music: Arrangement;
  capo: number;
  initialPattern?: RhythmPattern;
  initialChord?: Chord;
  initialCountIn: CountInBars;
  stopPlayback: boolean;
  onPlay: () => void;
  close: () => void;
};
type Library = ReturnType<typeof useRhythmPatterns>;
const chordKey = (c: Chord) => JSON.stringify([c.name, c.frets]);
const playable = (c: Chord) => c.frets.some(f => f >= 0);

function PatternChoice({ lib }: { lib: Library }) {
  const { pattern, mine, source, presets, selected } = lib;
  function options(list: RhythmPattern[]) {
    return list.map(p => <option key={p.id} value={p.id}>{p.name}</option>);
  }
  return <>
    <label>拍号<select aria-label="节奏拍号" value={pattern.meter}
      onChange={e => lib.changeMeter(e.target.value as Arrangement["meter"])}>
      {["4/4", "3/4", "6/8"].map(m => <option key={m}>{m}</option>)}
    </select></label>
    <label>节奏型<select aria-label="选择节奏型" value={pattern.id} onChange={e => lib.switchTo(e.target.value)}>
      {selected.id === "draft" && options([selected])}
      {source && <optgroup label="从谱面提取">{options([source])}</optgroup>}
      {mine.length > 0 && <optgroup label="我的节奏型">{options(mine)}</optgroup>}
      <optgroup label="内置节奏型">{options(presets)}</optgroup>
    </select></label>
  </>;
}

function EditPanel({ lib, chord }: { lib: Library; chord: Chord }) {
  const { pattern, index, change, personal, editing } = lib;
  return <>
    <div className="rg-tools">
      <button type="button" aria-expanded={editing} onClick={() => lib.setEditing(!editing)}>
        <PencilLine size={15}/>{editing ? "收起编辑" : "编辑节奏"}{lib.dirty && " *"}
      </button>
      <select value="" aria-label="新建空白节奏型" onChange={e => lib.create(Number(e.target.value))}>
        <option value="" disabled>＋ 新建节奏型</option>
        {rhythmGrids(pattern.meter).map(g => <option key={g.value} value={g.value}>{g.label}网格</option>)}
      </select>
      <p>{pattern.id.startsWith("score:") ? "提取弦序和起音，统一用所选和弦演奏。" : "点格子查看动作，编辑不改动原谱。"}</p>
    </div>
    {editing && <div className="rg-editing">
      <RhythmEditor pattern={pattern} index={index} chord={chord} change={change}/>
      <div className="rg-save">
        <input type="text" aria-label="节奏型名称" value={pattern.name} maxLength={40}
          onChange={e => change({ ...pattern, name: e.target.value })} placeholder="节奏型名称"/>
        {personal && <button type="button" onClick={() => lib.save(true)}>保存修改</button>}
        <button type="button" onClick={() => lib.save(false)}><Save size={14}/>{personal ? "另存为" : "保存节奏型"}</button>
        {personal && <button type="button" aria-label="删除节奏型" onClick={lib.remove}><Trash2 size={16}/></button>}
      </div>
    </div>}
    {lib.notice && <p className="rg-notice" role="status">{lib.notice}</p>}
  </>;
}

function TempoControl({ tempo, set, progressive, toggle }: {
  tempo: TrainingTempo;
  set: (tempo: TrainingTempo) => void;
  progressive: boolean;
  toggle: (on: boolean) => void;
}) {
  function field(key: keyof TrainingTempo, label: string, speed = false) {
    return <label>{label}<input type="number" aria-label={label} inputMode="numeric" min={speed ? 30 : 1}
      max={speed ? 240 : 20} value={tempo[key] || ""}
      onChange={e => set({ ...tempo, [key]: Number(e.target.value) })}/></label>;
  }
  return <>
    {field("startBpm", "起速 BPM", true)}
    <label className="rg-toggle"><input type="checkbox" checked={progressive}
      onChange={e => toggle(e.target.checked)}/>渐进提速</label>
    {progressive && <div className="rg-tempo">
      {field("targetBpm", "目标 BPM", true)}{field("stepBpm", "每次加速")}{field("everyLoops", "每阶段遍数")}
    </div>}
  </>;
}

export default function RhythmRoom({
  scoreId, music, capo, initialPattern, initialChord, initialCountIn, stopPlayback, onPlay, close,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const lib = useRhythmPatterns(music.meter, initialPattern);
  const { pattern } = lib;
  const chords = useMemo(() => {
    const choices = [...scoreShapes(music), ...CHORDS].filter(playable);
    return [...new Map(choices.map(c => [chordKey(c), c])).values()];
  }, [music]);
  const [choice, setChoice] = useState(() => chordKey(initialChord && playable(initialChord) ? initialChord : chords[0]));
  const chord = chords.find(c => chordKey(c) === choice) ?? chords[0];
  const [countIn, setCountIn] = useState(initialCountIn);
  const [sound, setSound] = useState("both");
  const [progressive, setProgressive] = useState(false);
  const [tempo, setTempo] = useState<TrainingTempo>(() => {
    const startBpm = Math.max(30, Math.min(240, Math.round(music.bpm)));
    return { startBpm, targetBpm: Math.min(240, startBpm + 20), stepBpm: 5, everyLoops: 4 };
  });
  const { startBpm } = tempo;
  const { music: temp, accents, muted, errors } = useMemo(() =>
    patternMusic(pattern, chord, startBpm), [pattern, chord, startBpm]);
  const plan = useMemo(() => buildPlayback(temp), [temp]);
  const order = useMemo(() => buildPickingOrder(plan, temp, capo), [plan, temp, capo]);
  const badTempo = progressive && (!isTrainingTempo(tempo) || !Number.isInteger(tempo.targetBpm));
  const problem = errors[0] || (badTempo ? "目标速度须为起速至 240 之间的整数，加速幅度与遍数为 1 至 20 的整数。" : "");
  const player = useArrangementPlayer(temp, capo, true, undefined, true, stopPlayback, "guitar", countIn, plan);
  const { stop, playing, counting, training } = player;
  const [starting, setStarting] = useState(false);
  const [assessing, setAssessing] = useState(false);
  const busy = starting || playing;
  const active = busy ? Math.min(pattern.steps.length - 1,
    Math.floor((player.position?.tickInBar ?? 0) / pattern.stepTicks)) : lib.index;
  const [last, setLast] = useState<TrainingRecord>();
  const [history, setHistory] = useState<TrainingRecord[]>();
  const [warning, setWarning] = useState("");
  function journal() { return readJournal(scoreId).filter(r => "rhythm" in r); }
  function persist(record: TrainingRecord) {
    if (!saveRecord(scoreId, record)) setWarning("记录只在本次打开期间保留，请检查浏览器存储权限。");
  }
  function rate(record: TrainingRecord, rating: Rating) {
    const updated = { ...record, rating };
    persist(updated);
    if (last?.id === record.id) setLast(updated);
    if (history) setHistory(journal());
  }
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const visibility = () => { if (document.hidden) stop(); };
    window.addEventListener("blur", stop);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      dialog.close();
      window.removeEventListener("blur", stop);
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [stop]);

  async function start() {
    if (busy || problem) return;
    setWarning("");
    setStarting(true);
    setLast(undefined);
    body.current?.scrollTo(0, 0);
    onPlay();
    try {
      await player.play(plan, true, {
        tempo: progressive ? tempo : undefined,
        rhythm: { click: sound !== "guitar", backing: sound !== "click", muted, accents },
        onFinish(stats) {
          const record = makeRecord({
            key: "rhythm:" + pattern.id,
            rhythm: { name: pattern.name.trim(), meter: pattern.meter, chord: chord.name, clickOnly: sound === "click" },
          }, startBpm, progressive, stats);
          if (record) { persist(record); setLast(record); }
        },
      });
    } catch {
      stop();
      setWarning("无法播放，请检查浏览器的声音权限后重试。");
    } finally { setStarting(false); }
  }
  function exit() {
    if (busy) stop();
    if (lib.canDiscard()) close();
  }
  return <><dialog ref={ref} className="training-room rhythm-room" aria-labelledby="rhythm-title" data-playing={busy}
    onCancel={e => {
      e.preventDefault();
      if (busy) stop();
      else if (history) setHistory(undefined);
      else exit();
    }}>
    <header>
      <div><h2 id="rhythm-title"><ListMusic size={21}/>节奏型训练</h2>
        <p>{busy ? pattern.name + " · " + chord.name + " · " + pattern.meter :
          "单和弦循环 · " + (capo ? "变调夹 " + capo + " 品" : "不夹变调夹")}</p></div>
      <button type="button" className="rg-history" disabled={busy}
        aria-pressed={!!history} onClick={() => setHistory(history ? undefined : journal())}>
        <History size={16}/>{history ? "返回训练" : "节奏记录"}
      </button>
      <button type="button" aria-label="关闭节奏型训练" onClick={exit}><X size={19}/></button>
    </header>
    {warning && <p className="rg-warning" role="alert">{warning}</p>}
    {history ? <Journal records={history} rate={rate}/> : <>
      <div className="rg-body" ref={body}>
        <fieldset className="rg-choices" disabled={busy}>
          <PatternChoice lib={lib}/>
          <label>练习和弦<select aria-label="练习和弦" value={chordKey(chord)} onChange={e => setChoice(e.target.value)}>
            {chords.map(c => <option key={chordKey(c)} value={chordKey(c)}>
              {c.name}　{c.frets.map(f => f < 0 ? "×" : f).join(" ")}
            </option>)}
          </select></label>
        </fieldset>
        <RhythmGrid pattern={pattern} order={order} active={active} playing={busy} counting={!!counting} select={lib.select}/>
        {!busy && <EditPanel lib={lib} chord={chord}/>}
        <fieldset className="rg-setup" disabled={busy}>
          <label>伴奏<select aria-label="节奏伴奏" value={sound} onChange={e => setSound(e.target.value)}>
            <option value="both">吉他 + 节拍</option><option value="guitar">仅吉他</option><option value="click">仅节拍</option>
          </select></label>
          <label>预备拍<select aria-label="节奏预备拍" value={countIn}
            onChange={e => setCountIn(Number(e.target.value) as CountInBars)}>
            <option value={0}>关闭</option><option value={1}>1 小节</option><option value={2}>2 小节</option>
          </select></label>
          <TempoControl tempo={tempo} set={setTempo} progressive={progressive} toggle={setProgressive}/>
        </fieldset>
        {last && !busy && <div className="rg-summary" aria-label="本次节奏小结">
          <strong>{"rhythm" in last && last.rhythm.name}</strong>
          <span>{durationLabel(last.ms)} · {last.loops} 遍 · {last.bpm} BPM</span>
          <Evaluation record={last} rate={rate}/>
        </div>}
      </div>
      <footer className="rg-transport">
        {problem ? <p role="alert">{problem}</p> :
          <div role="timer" aria-label="节奏练习进度">
            <b>{training?.bpm ?? startBpm} BPM</b>
            <span>{counting ? "预备拍 · 还剩 " + counting.remaining + " 拍" : training ?
              "已练 " + training.completedLoops + " 遍 · " + durationLabel(training.elapsedMs) :
              progressive ? "每 " + tempo.everyLoops + " 遍加 " + tempo.stepBpm + "，目标 " + tempo.targetBpm + " BPM" :
              pattern.meter === "6/8" ? "♩ 计速 · 第 1、4 拍加重" : "固定速度循环"}</span>
          </div>}
        {!busy && <button type="button" className="rg-assess" aria-label="节奏型演奏评分"
          disabled={!!problem} onClick={() => { onPlay(); setAssessing(true); }}>评分</button>}
        <button type="button" disabled={!!problem && !busy} onClick={busy ? stop : start}>
          {busy ? <Square size={15}/> : <Play size={15}/>}
          {busy ? counting ? "取消预备拍" : "停止节奏练习" : "开始节奏练习"}
        </button>
      </footer>
    </>}
  </dialog>
    {assessing && <ListeningRoom close={() => setAssessing(false)} piece={{
      scoreId, plan, music: temp, capo, muted, countIn, bpm: startBpm,
      label: pattern.name.trim() + " · " + chord.name,
    }}/>}
  </>;
}
