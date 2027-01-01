"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ListMusic, Play, Plus, Square, X } from "lucide-react";
import { EMPTY_ARRANGEMENT, beatLabel, type Arrangement, type ArrangementEvent } from "@/lib/arrangement";
import { appendAccompaniment, chordToken, parseProgression } from "@/lib/auto-accompaniment";
import { CHORDS, type Chord } from "@/lib/chords";
import type { RhythmPattern, RhythmStep } from "@/lib/rhythm-pattern";
import { useRhythmPatterns } from "@/hooks/use-rhythm-patterns";
import { useArrangementPlayer } from "./arrangement-player";
import { ChordDiagram, fretLabel, scoreShapes } from "./chord-transition";

type Props = {
  music: Arrangement;
  capo: number;
  onApply: (next: Arrangement) => void;
  onClose: () => void;
  initialProgression?: string;
};

function options(patterns: RhythmPattern[]) {
  return patterns.map(p => <option key={p.id} value={p.id}>{p.name}</option>);
}

function symbol(step: RhythmStep, event: ArrangementEvent) {
  if (step.action === "down") return "↓";
  if (step.action === "up") return "↑";
  if (step.action === "hold") return "延";
  if (step.action === "skip") return "空";
  if (step.action === "mute") return "切";
  return event.notes?.map(n => 6 - n.stringIndex).join("+");
}

function ShapeEditor({ name, choices, chord, set }: {
  name: string;
  choices: Chord[];
  chord?: Chord;
  set: (c: Chord) => void;
}) {
  const frets = chord?.frets ?? [-1, -1, -1, -1, -1, -1];
  return <div className="ac-shape">
    <ChordDiagram frets={frets} fingers={chord?.fingers} small/>
    <div>
      <select aria-label={name + " 的按法"} value={chord ? choices.indexOf(chord) : -1}
        onChange={e => set(choices[Number(e.target.value)] ?? {
          name, frets: [-1, -1, -1, -1, -1, -1], fingers: [0, 0, 0, 0, 0, 0],
        })}>
        {choices.map((c, i) => <option key={i} value={i}>{c.name}　{fretLabel(c.frets)}</option>)}
        <option value={-1}>自定义按法</option>
      </select>
      <div className="ac-frets">
        {frets.map((fret, i) => <label key={i}>{6 - i} 弦
          <input aria-label={name + " 第 " + (6 - i) + " 弦品位"} type="text" inputMode="numeric"
            value={fret < 0 ? "" : fret} placeholder="×" maxLength={2}
            onChange={e => {
              const value = e.target.value;
              if (value && (!/^\d+$/.test(value) || Number(value) > 24)) return;
              set({ name, frets: frets.map((f, j) => i !== j ? f : value ? Number(value) : -1),
                fingers: [0, 0, 0, 0, 0, 0] });
            }}/>
        </label>)}
      </div>
    </div>
  </div>;
}

export default function AutoAccompaniment({ music, capo, onApply, onClose, initialProgression }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(initialProgression ?? "C | G | Am | F");
  const [label, setLabel] = useState("伴奏段落");
  const [repeat, setRepeat] = useState(1);
  const [bar, setBar] = useState(0);
  const [selected, select] = useState("");
  const [custom, assign] = useState(() => new Map<string, Chord>());
  const [warning, warn] = useState("");
  const [starting, setStarting] = useState(false);
  const lib = useRhythmPatterns(music.meter);
  const { pattern } = lib;
  const catalog = useMemo(() => {
    const map = new Map<string, Chord[]>();
    for (const chord of [...scoreShapes(music), ...CHORDS]) {
      const key = chordToken(chord.name);
      const list = map.get(key) ?? [];
      if (!list.some(c => c.frets.join() === chord.frets.join() && c.fingers.join() === chord.fingers.join()))
        map.set(key, [...list, chord]);
    }
    return map;
  }, [music]);
  const draft = useMemo(() => {
    let bars: string[][] = [];
    const shapes = new Map<string, Chord>();
    try {
      bars = parseProgression(text);
      for (const name of bars.flat()) {
        const chord = custom.get(name) ?? catalog.get(name)?.[0];
        if (chord) shapes.set(name, chord);
      }
      const next = appendAccompaniment(music, { bars, label, repeat, pattern, shapes });
      const section = next.sections[next.sections.length - 1];
      return { next, audio: { ...next, sections: [section] }, bars, shapes, error: "" };
    } catch (e) {
      return { next: undefined, audio: EMPTY_ARRANGEMENT, bars, shapes,
        error: e instanceof Error ? e.message : "请检查和弦与节奏型。" };
    }
  }, [text, custom, catalog, label, repeat, music, pattern]);
  const { stop, play, position, playing } = useArrangementPlayer(draft.audio, capo, true, undefined, false, false, "guitar");
  useEffect(() => {
    const target = dialog.current!;
    target.showModal();
    const blur = () => { if (document.hidden) stop(); };
    window.addEventListener("blur", stop);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", blur);
    return () => {
      target.close();
      window.removeEventListener("blur", stop);
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", blur);
    };
  }, [stop]);

  const busy = playing || starting;
  const { shapes, bars, next, error } = draft;
  const names = [...new Set(bars.flat())];
  const name = names.includes(selected) ? selected : names.find(n => !shapes.has(n)) ?? names[0];
  const index = position ? position.event.bar.number - 1 : busy ? 0 : Math.min(bar, bars.length - 1);
  const events = draft.audio.sections[0]?.bars[index]?.events;
  const count = pattern.steps.length;
  const cols = count > 9 ? count % 2 ? count / 3 : count / 2 : count;
  const smallCols = count % 4 === 0 ? 4 : 3;
  const valid = !!next;
  function edit(value: string) {
    setText(value);
    select("");
    setBar(0);
  }
  async function listen() {
    if (busy) { stop(); return; }
    if (!valid) return;
    setStarting(true);
    warn("");
    preview.current?.scrollIntoView({ block: "nearest" });
    try { await play(); }
    catch { stop(); warn("试听失败，请检查浏览器的声音权限。"); }
    finally { setStarting(false); }
  }
  function close() { stop(); onClose(); }

  return <dialog className="training-room ac-room" ref={dialog} aria-labelledby="ac-title"
    onCancel={e => { e.preventDefault(); if (busy) stop(); else close(); }}
    onKeyDown={e => e.stopPropagation()}>
    <header>
      <div><h2 id="ac-title"><ListMusic size={21}/>自动编排</h2>
        <p><span>和弦伴奏 · </span>{music.bpm} BPM{capo ? " · Capo " + capo : ""}</p>
      </div>
      <button type="button" aria-label="关闭自动编排" onClick={close}><X size={19}/></button>
    </header>
    <div className="ac-body">
      <fieldset disabled={busy} className="ac-fields">
        <div className="ac-settings">
          <label>段落名称<input aria-label="段落名称" maxLength={30} value={label}
            onChange={e => setLabel(e.target.value)}/></label>
          <label>遍数<select aria-label="段落遍数" value={repeat} onChange={e => setRepeat(Number(e.target.value))}>
            {Array.from({ length: 8 }, (_, i) => <option key={i} value={i + 1}>{i + 1} 遍</option>)}
          </select></label>
          <label>拍号<select aria-label="伴奏拍号" disabled={!!music.sections.length}
            value={pattern.meter} onChange={e => lib.changeMeter(e.target.value as Arrangement["meter"])}>
            {["4/4", "3/4", "6/8"].map(m => <option key={m}>{m}</option>)}
          </select></label>
          <label>节奏型<select aria-label="伴奏节奏型" value={pattern.id} onChange={e => lib.switchTo(e.target.value)}>
            {lib.mine.length > 0 && <optgroup label="我的节奏型">{options(lib.mine)}</optgroup>}
            <optgroup label="内置节奏型">{options(lib.presets)}</optgroup>
          </select></label>
        </div>
        {lib.notice && <p role="status">{lib.notice}</p>}
        <div className="ac-compose">
          <div>
            <label>和弦进行<textarea aria-label="和弦进行" placeholder="C | G | Am | F" rows={2}
              spellCheck={false} value={text} onChange={e => edit(e.target.value)}/></label>
            <p>空格分隔小节。用竖线分节时，节内和弦平分拍数。</p>
            <div className="ac-samples">
              {initialProgression && <button type="button" onClick={() => edit(initialProgression)}>恢复识别和弦</button>}
              {["C | G | Am | F", "C G | Am F"].map(example =>
                <button type="button" key={example} onClick={() => edit(example)}>
                  {example}
                </button>)}
            </div>
          </div>
          {name && <div className="ac-editor">
            <div className="ac-names" role="group" aria-label="核对和弦按法">
              {names.map(token => <button type="button" key={token} aria-pressed={name === token}
                data-missing={!shapes.get(token)?.frets.some(f => f >= 0)}
                onClick={() => select(token)}>{token}</button>)}
            </div>
            <ShapeEditor name={name} choices={catalog.get(name) ?? []} chord={shapes.get(name)}
              set={chord => { select(name); assign(new Map(custom).set(name, chord)); }}/>
            <p>0 为空弦，留空不弹。段内同名和弦共用按法。</p>
          </div>}
        </div>
      </fieldset>
      {error && <p className="ac-error" role="alert">{error}</p>}
      {events && <div ref={preview} className="ac-preview" aria-label="伴奏预览">
        <div className="ac-caption">
          <label>第 <select aria-label="预览小节" disabled={busy} value={index}
            onChange={e => setBar(Number(e.target.value))}>
            {bars.map((_, i) => <option key={i} value={i}>{i + 1}</option>)}
          </select> / {bars.length} 小节</label>
          <span>{position ? "第 " + position.event.bar.sectionPass + " 遍 · " +
            beatLabel(position.tickInBar - position.tickInBar % pattern.stepTicks, pattern.meter) :
            "↓ 下扫　↑ 上扫　数字为弦号"}</span>
        </div>
        <div className="ac-cells" style={{ "--ac-cols": cols, "--ac-small": smallCols } as CSSProperties}>
          {events.map((event, i) => <div key={event.id} data-current={event.id === position?.event.event.id}
            data-beat={i * pattern.stepTicks % (pattern.meter === "6/8" ? 12 : 24) === 0}>
            <small>{event.chord?.name}{pattern.steps[i].accent && <b aria-label="重音">&gt;</b>}</small>
            <strong data-long={(pattern.steps[i].strings?.length ?? 0) > 2}>{symbol(pattern.steps[i], event)}</strong>
          </div>)}
        </div>
        <p>空表示空挥，延表示延续。{pattern.steps.some(s => s.action === "mute") && "切表示止音拍弦。"}
          {pattern.steps.some(s => s.accent) && "「>」表示重音，试听和写谱都会保留。"}</p>
      </div>}
      {warning && <p role="alert" className="ac-error">{warning}</p>}
    </div>
    <footer>
      <p>{music.sections.length ? "沿用原拍号，追加到末尾" : "生成可编辑的伴奏段落"}{valid && " · " + bars.length + " 小节 × " + repeat + " 遍"}</p>
      <button type="button" onClick={listen} disabled={!valid || starting}>
        {busy ? <Square size={15}/> : <Play size={15}/>}{busy ? "停止试听" : "试听段落"}
      </button>
      <button type="button" disabled={!valid || busy} onClick={() => { if (next) onApply(next); }}>
        <Plus size={16}/>追加到写谱
      </button>
    </footer>
  </dialog>;
}
