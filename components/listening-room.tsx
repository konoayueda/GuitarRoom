"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, History, Mic, MicOff, Play, Square, X } from "lucide-react";
import { useListening } from "@/hooks/use-listening";
import type { CountInBars } from "@/lib/count-in";
import { buildScoreTargets } from "@/lib/performance-score";
import { readCalibration, saveCalibration } from "@/lib/performance-history";
import type { PerformancePiece, TakeOptions } from "@/lib/performance-take";
import GuitarTuner from "./guitar-tuner";
import { PerformanceHistory, PerformanceReport, ScorePrompt, ScoringRules } from "./performance-panel";

type Mode = "tuner" | "score" | "history";
type Props = { piece?: PerformancePiece; close: () => void };

function Signal({ mic }: { mic: ReturnType<typeof useListening> }) {
  const live = mic.connection === "live";
  const level = 20 * Math.log10(Math.max(0.0001, mic.reading?.rms ?? 0));
  const peak = mic.reading?.peak ?? 0;
  const amount = Math.max(0, Math.min(100, (level + 65) * 100 / 65));
  return <section className="mic-signal" aria-label="麦克风输入">
    <div className="listen-line">
      <div className="mic-source">
        {live ? <Mic size={15}/> : <MicOff size={15}/>}
        {mic.devices.length > 0 ?
          <select aria-label="输入设备" disabled={!!mic.position || mic.connection === "pending"}
            value={mic.deviceId} onChange={e => mic.changeDevice(e.target.value)}>
            <option value="">系统默认麦克风</option>
            {mic.devices.filter(d => d.deviceId !== "default").map((d, i) =>
              <option key={d.deviceId} value={d.deviceId}>{d.label || "设备 " + (i + 1)}</option>)}
          </select> :
          <span>{live ? mic.label : mic.connection === "pending" ? "请在浏览器中允许麦克风" : "麦克风未开启"}</span>}
      </div>
      {live && <b data-clip={peak > 0.98}>{peak > 0.98 ? "过响 · 请稍远" :
        level < -60 ? "等待声音" : Math.round(level) + " dBFS"}</b>}
    </div>
    <div className="mic-meter" role="meter" aria-label="输入电平" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(amount)}><i style={{ width: amount + "%" }}/></div>
  </section>;
}

function Settings({ options, change }: { options: TakeOptions; change: (o: TakeOptions) => void }) {
  return <div className="take-settings">
    <label>预备拍<select value={options.countIn} aria-label="评分预备拍"
      onChange={e => change({ ...options, countIn: Number(e.target.value) as CountInBars })}>
      <option value={0}>关闭</option><option value={1}>1 小节</option><option value={2}>2 小节</option>
    </select></label>
    <label>节拍提示<select aria-label="评分节拍提示" value={options.click ? "sound" : "silent"}
      onChange={e => change({ ...options, click: e.target.value === "sound" })}>
      <option value="silent">仅看拍点</option><option value="sound">耳机节拍</option>
    </select></label>
    <label title="正值从检测时间中扣除。使用有线耳机可减少延迟。">延迟补偿<select
      aria-label="延迟补偿" value={options.latencyMs}
      onChange={e => change({ ...options, latencyMs: Number(e.target.value) })}>
      {Array.from({ length: 41 }, (_, i) => <option key={i} value={(i-10)*10}>{(i-10)*10} ms</option>)}
    </select></label>
  </div>;
}

export default function ListeningRoom({ piece, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const mic = useListening();
  const [mode, setMode] = useState<Mode>(piece ? "score" : "tuner");
  const [options, setOptions] = useState<TakeOptions>(() => ({
    ...readCalibration(), click: false, countIn: piece?.countIn ?? 1,
  }));
  const [temporary, setTemporary] = useState(false);
  function configure(next: TakeOptions) {
    setOptions(next);
    if (next.a4 !== options.a4 || next.latencyMs !== options.latencyMs) {
      setTemporary(!saveCalibration(next));
    }
  }
  const targets = useMemo(() => piece ? buildScoreTargets(piece.plan,
    { ...piece.music, bpm: piece.bpm }, piece.capo, piece.muted) : [],
    [piece]);
  const running = !!mic.position;
  const result = mode === "score" && mic.result;
  const live = mic.connection === "live";
  const pending = mic.connection === "pending";
  const dense = useMemo(() => targets.some((t, i) => i && t.ms - targets[i - 1].ms < 100), [targets]);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  function top() { body.current?.scrollTo(0, 0); }
  function switchTo(view: Mode) {
    if (view === mode) return;
    if (view === "tuner") mic.reset();
    else mic.stop();
    setMode(view);
    top();
  }
  function exit() { mic.stop(); close(); }
  function start() {
    if (piece && targets.length) {
      mic.start(piece, targets, options);
      top();
    }
  }
  return <dialog className="listening-room" aria-labelledby="listen-heading" ref={dialog}
    onCancel={e => {
      e.preventDefault();
      if (running || pending) mic.stop();
      else exit();
    }}>
    <header className="listen-line">
      <h2 id="listen-heading"><AudioLines size={21}/>{piece ? "演奏评分" : "吉他调音器"}</h2>
      {live && <span className="mic-live">正在拾音</span>}
      <button type="button" aria-label="关闭拾音窗口" onClick={exit}><X size={19}/></button>
    </header>
    {piece && <nav aria-label="拾音工具">
      <button type="button" disabled={running} aria-pressed={mode === "score"} onClick={() => switchTo("score")}>本次演奏</button>
      <button type="button" disabled={running} aria-pressed={mode === "tuner"} onClick={() => switchTo("tuner")}>调音器</button>
      <button type="button" disabled={running} aria-pressed={mode === "history"} onClick={() => switchTo("history")}>
        <History size={15}/>评分记录
      </button>
    </nav>}
    <div className="listen-body" ref={body}>
      {mode === "tuner" && <GuitarTuner live={live || pending} hz={mic.reading?.hz}
        a4={options.a4} setA4={a4 => configure({ ...options, a4 })}/>}
      {mode === "history" && piece && <PerformanceHistory scoreId={piece.scoreId}/>}
      {mode === "score" && piece && (result ?
        <PerformanceReport piece={piece} result={result} a4={options.a4} latency={options.latencyMs}/> :
        <>
          <ScorePrompt piece={piece} targets={targets} position={mic.position}/>
          {!running && !!targets.length && <>
            <Settings options={options} change={configure}/>
            <p className="listen-muted">按当前起速演奏一遍，保留段落反复。单音评音高和节奏，多弦及切音只评节奏。
              {options.click ? "请戴耳机，防止节拍声被拾取。" : "吉他、唱音和节拍器均静音。"}
              {options.a4 !== 440 && "基准音 A4 为 " + options.a4 + " Hz。"}
              {options.latencyMs !== 0 && "正补偿值从实测时间中扣除。"}
            </p>
            {dense && <p className="listen-alert">拨弦间隔较短，快速连拨可能合并或难以辨音。建议先降低速度。</p>}
            <ScoringRules/>
          </>}
        </>
      )}
      {mode !== "history" && !result && <Signal mic={mic}/>}
    </div>
    {temporary && !running && <p className="listen-alert">浏览器暂时无法保存校准设置，仅本次生效。</p>}
    {mic.error && <p className="listen-alert" role="alert">{mic.error}</p>}
    {mode !== "history" && <footer>
      {result ? <>
        <span>{result.total === null ? "未写入记录" : "本遍结束 · 已关闭拾音"}</span>
        <button className="listen-primary" type="button" onClick={() => {mic.reset(); top();}}>再练一遍</button>
      </> : <>
        {!(live && piece && mode === "score" && !running) &&
          <span>{running ? "本遍完成后自动停止" : "仅在本机分析，不录音、不上传"}</span>}
        {live || pending ?
          <button type="button" className="listen-stop" onClick={() => mic.stop()}>
            <Square size={14}/>{pending ? "取消授权请求" : running ? "取消本遍" : "停止拾音"}
          </button> :
          <button type="button" className="listen-primary" disabled={mode === "score" && !targets.length}
            onClick={() => void mic.connect()}>
            <Mic size={16}/>开启麦克风
          </button>}
        {live && piece && mode === "score" && !running &&
          <button className="listen-primary" type="button" onClick={start} disabled={!targets.length}>
            <Play size={15}/>开始评分
          </button>}
      </>}
    </footer>}
  </dialog>;
}
