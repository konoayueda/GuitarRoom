"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Check, Volume2 } from "lucide-react";
import { TUNING } from "@/lib/chords";
import { audioContext, melodyTone } from "@/lib/audio";
import { midiHz, noteName, tuningReading } from "@/lib/pitch";

const ticks = Array.from({ length: 41 }, (_, i) => i - 20);
const Scale = memo(function Scale() {
  return <g>
    <path d="M 46 134 A 220 220 0 0 1 414 134" stroke="#a79e78" strokeWidth="1" fill="none"/>
    <path d="M 208 36 Q 230 33.9 252 36" stroke="#bcdfa1" strokeWidth="4" fill="none"/>
    {ticks.map(i => <line key={i} x1="230" x2="230" y1="42"
      y2={i % 5 ? 49 : 56} stroke={Math.abs(i) <= 2 ? "#c3efa5" : "#e2d6b5"}
      strokeWidth={i % 5 ? 1 : 1.8} transform={"rotate(" + i * 2.8 + " 230 255)"}/>)}
    {[-50,-25,0,25,50].map(n => <text key={n} x="230" y="25" textAnchor="middle"
      fill="#ede2c4" fontSize="14" transform={"rotate(" + n * 1.12 + " 230 255)"}>
      {n > 0 ? "+" : ""}{n}
    </text>)}
  </g>;
});

export default function GuitarTuner({ hz, live, a4, setA4 }: {
  hz?: number; live: boolean; a4: number; setA4: (n: number) => void;
}) {
  const [locked, lock] = useState<number>();
  const [failed, setFailed] = useState(false);
  const tone = useRef<OscillatorNode | undefined>(undefined);
  const generation = useRef(0);
  useEffect(() => {
    const cancel = () => {
      generation.current++;
      tone.current?.stop();
      tone.current = undefined;
    };
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, [live, locked, a4]);

  const pitch = hz ? tuningReading(hz, locked, a4) : undefined;
  const target = locked ?? pitch?.string;
  const cents = pitch?.cents ?? 0;
  const inTune = !!pitch && Math.abs(cents) <= 5;
  const instruction = !live ? "开启麦克风后，轻拨一根空弦" :
    !pitch ? "请单独拨响一根空弦，让声音持续" :
    inTune ? "音准合适" : Math.abs(cents) > 100 ? "偏差较大，请先核对弦号和八度" :
    cents < 0 ? "音偏低，稍微调紧" : "音偏高，稍微放松";
  const angle = Math.max(-50, Math.min(50, cents)) * 1.12;
  async function reference() {
    const id = ++generation.current;
    setFailed(false);
    try {
      const ctx = audioContext();
      await ctx.resume();
      if (id !== generation.current) return;
      tone.current?.stop();
      const midi = TUNING[6 - (locked ?? 6)] + 12 * Math.log2(a4 / 440);
      tone.current = melodyTone(midi, ctx.currentTime + 0.02, ctx.currentTime + 1.5, 0.13);
    } catch { setFailed(true); }
  }

  return <section className="tuning" aria-label="标准六弦调音">
    <div className="listen-line tuning-options">
      <label>基准音 A4
        <select aria-label="基准音 A4" value={a4} onChange={e => setA4(Number(e.target.value))}>
          {Array.from({ length: 21 }, (_, i) => <option key={i} value={430 + i}>{430 + i} Hz</option>)}
        </select>
      </label>
      <button type="button" onClick={reference} disabled={live}
        title={live ? "请先停止拾音，避免参考音被识别" : "播放目标弦的标准音"}>
        <Volume2 size={16}/>听 {noteName(TUNING[6 - (target ?? 6)])} 参考音
      </button>
    </div>
    <div className="tune-face" data-ready={inTune} data-signal={!!pitch}>
      <svg viewBox="0 0 460 168" aria-hidden="true">
        <Scale/>
        <g className="tune-needle" style={{ transform: "rotate(" + angle + "deg)" }}>
          <path d="M 230 30 L 234 88 L 226 88 Z" fill="currentColor" />
          <circle cx="230" cy="87" r="4" fill="currentColor"/>
        </g>
      </svg>
      <div className="tune-note">
        <small>{pitch ? pitch.string + " 弦" : locked ? locked + " 弦" : "自动识别"}</small>
        <strong>{pitch?.note ?? (locked ? noteName(TUNING[6 - locked]) : "—")}</strong>
        <span>{pitch ? (Math.round(cents) > 0 ? "+" : "") + Math.round(cents) + " 音分" : "等待拨弦"}</span>
      </div>
      <div className="tune-values">
        <div>实测<b>{pitch && hz ? pitch.nearest + " · " + hz.toFixed(1) + " Hz" : "—"}</b></div>
        <div>目标<b>{target ? midiHz(TUNING[6 - target], a4).toFixed(1) + " Hz" : "标准调弦"}</b></div>
      </div>
    </div>
    <p className="tune-hint" data-ready={inTune}>{inTune && <Check size={16}/>}{instruction}</p>
    <div className="tune-strings" role="group" aria-label="选择琴弦">
      <button type="button" aria-pressed={!locked} onClick={() => lock(undefined)}>自动</button>
      {TUNING.map((midi, i) => <button type="button" key={midi}
        aria-label={"锁定 " + (6 - i) + " 弦 " + noteName(midi)}
        aria-pressed={locked === 6 - i} data-detected={target === 6 - i && !locked}
        onClick={() => lock(6 - i)}>
        <strong>{noteName(midi)}</strong><small>{6 - i} 弦</small>
      </button>)}
    </div>
    <p className="listen-muted">从粗到细依次为 6 至 1 弦。取下变调夹，轻按其余弦止音。偏差在 ±5 音分内时显示绿色。</p>
    {failed && <p role="alert">暂时无法播放参考音，请检查浏览器声音设置。</p>}
  </section>;
}
