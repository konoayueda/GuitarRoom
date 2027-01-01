"use client";

import { useEffect, useRef, useState } from "react";
import { AudioLines, Play, Square, X } from "lucide-react";
import { previewGuitarTone } from "@/lib/audio";
import type { Arrangement, WrittenNote } from "@/lib/arrangement";
import {
  expressionIssue, guitarTechniques, techniqueMarks, techniqueNames, toneNames as tones,
  type GuitarTechnique,
} from "@/lib/guitar-expression";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import "./score-expression.css";

type Tone = NonNullable<Arrangement["tone"]>;

export function ToneControl({ tone = "steel", onChange, onPlay }: {
  tone?: Tone;
  onChange: (tone: Tone) => void;
  onPlay: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const cancel = useRef<() => void>(undefined);
  useEffect(() => () => cancel.current?.(), []);
  function stop() {
    cancel.current?.();
    setPlaying(false);
  }
  function audition(next: Tone) {
    cancel.current?.();
    onPlay();
    setPlaying(true);
    cancel.current = previewGuitarTone(next, () => setPlaying(false));
  }
  return (
    <div className="score-tone" role="group" aria-label="吉他音色">
      <header><strong>吉他音色</strong>
        <button type="button" onClick={() => playing ? stop() : audition(tone)}>
          {playing ? <Square size={12}/> : <Play size={12}/>}
          {playing ? "停止示范" : "试听音色"}
        </button>
      </header>
      <div>{(Object.keys(tones) as Tone[]).map(key =>
        <button type="button" key={key} aria-pressed={tone === key}
          onClick={() => {
            if (tone !== key) onChange(key);
            audition(key);
          }}>{tones[key]}</button>
      )}</div>
    </div>
  );
}

type ExpressionAction = GuitarTechnique | "accent";
export default function ScoreExpression({ note, previous, simultaneous, locked, active, apply, ...audio }: {
  note?: WrittenNote;
  previous?: WrittenNote;
  simultaneous: boolean;
  locked: boolean;
  active: boolean;
  apply: (action: ExpressionAction) => void;
  tone?: Tone;
  onChange: (tone: Tone) => void;
  onPlay: () => void;
}) {
  const [open, setOpen] = useState(false);
  const connected = note && previous && previous.startTick + previous.durationTicks === note.startTick;
  const advice = !note ? "点选谱上的音符，再为它添加技巧或重音。"
    : previous?.tieToNext && connected ? "续音无需重拨。请在延音起点标记技巧。"
    : !connected ? "击、勾、滑需先在同弦写好相连的两个音，再选后音。"
    : simultaneous ? "技巧只应用到选中的弦。切音需要独占一个拍位。"
    : "击弦向高品，勾弦向低品。滑音两端都要按品。";
  return <Popover open={open && active && !locked} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button className="expression-trigger" type="button" disabled={locked}
        aria-label="演奏技巧与音色" title="演奏技巧与音色"
        data-marked={!!(note?.technique || note?.accent)}>
        <AudioLines size={17}/><small>技巧</small>
      </button>
    </PopoverTrigger>
    <PopoverContent className="expression-panel" align="start" collisionPadding={8}
      aria-label="演奏技巧与音色">
      <header><strong>演奏技巧</strong>
        <span>{note ? note.technique === "mute" ? "全弦止音" :
          `${6 - note.stringIndex} 弦 · ${connected && previous.technique !== "mute" ? previous.fret + " → " : ""}${note.fret} 品`
          : "未选音符"}</span>
        <button aria-label="关闭技巧面板" onClick={() => setOpen(false)}><X size={16}/></button>
      </header>
      <div className="expression-grid">
        {([...guitarTechniques, "accent"] as const).map(action => {
          const accent = action === "accent";
          const name = accent ? "重音" : techniqueNames[action];
          const enabled = accent ? note?.accent : note?.technique === action;
          const issue = note ? expressionIssue(note, previous, accent ? note.technique : action,
            simultaneous, accent || note.accent) : "请先选中音符。";
          return <button type="button" key={action} aria-label={name} aria-pressed={!!enabled}
            title={enabled ? "移除" + name : issue ?? name}
            disabled={!enabled && !!issue} onClick={() => apply(action)}>
            <b>{accent ? ">" : techniqueMarks[action]}</b>
            {action === "palm" ? "闷音" : action === "harmonic" ? "泛音" : name}
          </button>;
        })}
      </div>
      <p>{advice}泛音用数字标在 5、7 或 12 品。</p>
      <ToneControl {...audio}/>
      <p>切换时试听 C 和弦，音色随整份编排保存。</p>
    </PopoverContent>
  </Popover>;
}
