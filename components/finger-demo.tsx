"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Pause, Play, RotateCcw, SkipBack, SkipForward, Waypoints } from "lucide-react";
import type { Chord } from "@/lib/chords";
import { demoPose, fretY, makeFingerDemo, stringX, type FingerDemoPlan } from "@/lib/finger-demo";

type Pair = { from: Chord; to: Chord };
const strings = [6, 5, 4, 3, 2, 1];
const motionQuery = "(prefers-reduced-motion: reduce)";

function Marker({ finger, x1, x2, y, radius = 11, strength = 1, action, anchorX }: {
  finger: number; x1: number; x2: number; y: number;
  radius?: number; strength?: number; action: string; anchorX?: number;
}) {
  if (!strength) return null;
  const center = anchorX ?? (x1 + x2) / 2;
  return (
    <g data-finger={finger} data-action={action} opacity={strength}>
      {x1 !== x2 && <line x1={x1} x2={x2} y1={y} y2={y}
        stroke="currentColor" strokeWidth={radius * 1.75} strokeLinecap="round" />}
      <circle cx={center} cy={y} r={radius} fill={anchorX ? "#315741" : "currentColor"} />
      <text x={center} y={y + 4.6} fill="white" fontSize="14" fontWeight="700">{finger || "?"}</text>
    </g>
  );
}

function Fingerboard({ plan, from, to, progress }: Pair & {
  plan: FingerDemoPlan; progress: number;
}) {
  const { rows, tracks } = plan;
  const bottom = 25 + rows.length * 30;
  const target = progress >= 0.68;
  const chord = target ? to : from;
  const positions = chord.frets.map(f => f < 0 ? "不弹" : f ? f + "品" : "空弦");
  return (
    <svg className="fd-board" viewBox={`0 0 260 ${bottom + 23}`} textAnchor="middle"
      role="img" aria-label={`${chord.name} 从六弦到一弦，${positions.join("，")}`}>
      <rect x="44" y="25" width="180" height={bottom - 25} fill="#f8f3e8" />
      {rows.map((fret, i) => (
        <g key={fret}>
          <text x="26" y={fretY(i) + 4.5} textAnchor="end">{fret}</text>
          <line x1="44" x2="224" y1={fretY(i) - 15} y2={fretY(i) - 15}
            stroke="#988c79" strokeWidth={fret === 1 ? 3 : 1}
            strokeDasharray={i && rows[i - 1] + 1 !== fret ? "4 4" : undefined} />
        </g>
      ))}
      <line x1="44" x2="224" y1={bottom} y2={bottom} stroke="#988c79" />
      {strings.map((s, i) => (
        <g key={s} transform={`translate(${stringX(s)},0)`}>
          <line y1="25" y2={bottom} stroke="#8a7f6c" strokeWidth={2 - i * 0.22} />
          <text y={bottom + 17}>{s}</text>
          {chord.frets[i] <= 0 && <text y="17" fontSize="17">{chord.frets[i] ? "×" : "○"}</text>}
        </g>
      ))}
      {progress < 1 && tracks.map(track => {
        if (track.action !== "move" && track.action !== "place") return null;
        const start = demoPose(rows, track, 0), end = demoPose(rows, track, 1);
        const a = (start.x1 + start.x2) / 2, b = (end.x1 + end.x2) / 2;
        const cy = (start.y + end.y) / 2 + (start.y > end.y ? 24 : -24);
        return (
          <g key={track.finger} stroke="#ab5e37" strokeWidth="1.6" fill="none" strokeDasharray="4 3">
            {track.action === "move" && <path d={`M${a} ${start.y} Q${(a + b) / 2} ${cy} ${b} ${end.y}`} />}
            <circle cx={b} cy={end.y} r="11" fill="#fff5e4" />
          </g>
        );
      })}
      {(target ? plan.after : plan.before).map(point => (
        <Marker key={point.bass} finger={point.finger} action="compare"
          x1={stringX(point.bass)} x2={stringX(point.treble)} y={fretY(rows.indexOf(point.fret))} />
      ))}
      {tracks.map(track => (
        <Marker key={track.finger} finger={track.finger} action={track.action}
          {...demoPose(rows, track, progress)} />
      ))}
    </svg>
  );
}

function DemoPlayer({ from, to }: Pair) {
  const plan = useMemo(() => makeFingerDemo(from, to), [from, to]);
  const { stages } = plan;
  const pair = JSON.stringify([from.name, from.frets, from.fingers, to.name, to.frets, to.fingers]);
  const [reduced, setReduced] = useState(() => window.matchMedia(motionQuery).matches);
  const [frame, setFrame] = useState({ pair, progress: 0, playing: !reduced && plan.animated });
  // During follow-along, the panel can switch to a different grip in the
  // middle of a motion. Never run the old demonstration over new markings.
  if (frame.pair !== pair) setFrame({ pair, progress: 0, playing: false });
  const { progress, playing } = frame;
  const done = progress === 1;
  const stage = stages.findLastIndex(s => progress >= s.at);
  const step = stages[stage];
  const canAnimate = plan.animated && !reduced;
  function seek(index: number) {
    setFrame({ pair, playing: false, progress: stages[index].at });
  }
  useEffect(() => {
    const media = window.matchMedia(motionQuery);
    const pause = () => setFrame(old => old.playing ? { ...old, playing: false } : old);
    const changeMotion = () => {
      setReduced(media.matches);
      if (media.matches) pause();
    };
    media.addEventListener("change", changeMotion);
    document.addEventListener("visibilitychange", pause);
    return () => {
      media.removeEventListener("change", changeMotion);
      document.removeEventListener("visibilitychange", pause);
    };
  }, []);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now(), request = 0;
    function tick(now: number) {
      const advance = Math.max(0, now - last) / 3600;
      last = now;
      setFrame(old => {
        if (old.pair !== pair || !old.playing) return old;
        const progress = Math.min(1, old.progress + advance);
        return { pair, progress, playing: progress < 1 };
      });
      request = requestAnimationFrame(tick);
    }
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [pair, playing]);
  return (
    <div className="fd-player" data-playing={playing}>
      <Fingerboard from={from} to={to} plan={plan} progress={progress} />
      <div className="fd-caption" role="status">
        <strong>{step.label}</strong>
        <span>{step.detail}</span>
        <small>{stage + 1} / {stages.length}</small>
      </div>
      <div className="fd-progress" aria-hidden="true">
        <i style={{ transform: `scaleX(${progress})` }} />
      </div>
      <div className="fd-controls">
        <button type="button" disabled={!stage && !progress} aria-label="演示上一步"
          title="上一步" onClick={() => seek(Math.max(0, stage - 1))}><SkipBack size={16} /></button>
        {canAnimate ? (
          <button type="button" className="fd-play"
            onClick={() => setFrame({ pair, progress: done ? 0 : progress, playing: !playing })}>
            {playing ? <Pause size={15} /> : done ? <RotateCcw size={15} /> : <Play size={15} />}
            {playing ? "暂停演示" : done ? "重播演示" : progress ? "继续演示" : "播放演示"}
          </button>
        ) : (
          <button type="button" className="fd-play" onClick={() => seek(done ? 0 : stage + 1)}>
            {done ? <RotateCcw size={15} /> : <SkipForward size={15} />}
            {done ? "回到起手" : "分步查看"}
          </button>
        )}
        <button type="button" aria-label="演示下一步" disabled={done} title="下一步"
          onClick={() => seek(stage + 1)}><SkipForward size={16} /></button>
        {canAnimate && (
          <button type="button" aria-label="从头重播" title="从头重播"
            onClick={() => setFrame({ pair, progress: 0, playing: true })}><RotateCcw size={16} /></button>
        )}
      </div>
      <p>绿点保持，陶土色表示变化。{plan.uncertain && "问号处仅对照弦品。"}
        {plan.rows.some((n, i) => i > 0 && n > plan.rows[i - 1] + 1) && "品位虚线处有省略。"}
      </p>
    </div>
  );
}

export default function FingerDemo({ from, to }: Pair) {
  const id = useId();
  const section = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (open) section.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [open]);
  return (
    <section className="finger-demo" ref={section}>
      <button type="button" className="fd-toggle" aria-label="动态指型演示" aria-expanded={open}
        aria-controls={id} onClick={() => setOpen(!open)}>
        <Waypoints size={16} />
        动态指型演示
        <span title={from.name + " → " + to.name}>{from.name} → {to.name}</span>
        <ChevronDown size={16} />
      </button>
      <div id={id} hidden={!open}>{open && <DemoPlayer from={from} to={to} />}</div>
    </section>
  );
}
