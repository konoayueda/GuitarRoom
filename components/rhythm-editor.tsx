"use client";

import { useId } from "react";
import { Eraser } from "lucide-react";
import { beatLabel } from "@/lib/arrangement";
import type { Chord } from "@/lib/chords";
import type { RhythmPattern, RhythmStep } from "@/lib/rhythm-pattern";

type Action = RhythmStep["action"];
const actions: [Action, string, string][] = [
  ["down", "↓", "下扫"], ["up", "↑", "上扫"], ["mute", "×", "切音"],
  ["skip", "·", "空挥"], ["hold", "—", "延续"], ["bass", "P", "低音"],
  ["pluck", "+", "拨弦"],
];
const strings = [6, 5, 4, 3, 2, 1];

export function RhythmEditor({ pattern, index, chord, change }: {
  pattern: RhythmPattern;
  index: number;
  chord: Chord;
  change: (next: RhythmPattern) => void;
}) {
  const controlsId = useId();
  const step = pattern.steps[index];
  if (!step) return null;
  const { action, accent } = step;
  const sweep = action === "up" || action === "down";
  const pick = action === "pluck";
  const available = strings.filter(s => chord.frets[6 - s] >= 0);
  const selected = step.strings ?? (sweep ? available : []);
  const conflict = selected.filter(s => !available.includes(s));
  const previous = pattern.steps.slice(0, index)
    .findLast(s => s.action !== "hold" && s.action !== "skip");
  const canHold = !!previous && previous.action !== "mute";
  const canAccent = action !== "skip" && action !== "hold";
  const bass = available[0];
  const ordered = strings.filter(s => selected.includes(s));
  if (action === "up") ordered.reverse();

  function apply(next: RhythmStep) {
    change({ ...pattern, steps: pattern.steps.map((s, i) => i === index ? next : s) });
  }
  function setAction(next: Action) {
    if (next === action) return;
    const edit: RhythmStep = { action: next };
    if (accent && next !== "hold" && next !== "skip") edit.accent = true;
    if (next === "pluck") {
      // Start on a playable middle string. Preserve a deliberate subset
      // when switching from a sweep to a simultaneous pluck.
      const subset = step.strings?.filter(s => available.includes(s));
      edit.strings = subset?.length && subset.length <= 4 ? subset :
        [available.includes(3) ? 3 : bass];
    }
    if (sweep && (next === "down" || next === "up") && step.strings)
      edit.strings = step.strings;
    apply(edit);
  }
  function toggleString(s: number) {
    const subset = strings.filter(n => n === s ? !selected.includes(n) : selected.includes(n));
    apply(subset.length ? { ...step, strings: subset } : { action: "skip" });
  }
  const hint = !bass ? "当前指型没有可弹的弦。"
    : conflict.length ? `${chord.name} 不弹 ${conflict.join("、")} 弦，点对应弦号移除。`
    : action === "bass" ? `随指型取最低可弹弦，${chord.name} 为 ${bass} 弦。`
    : action === "mute" ? "截断余音，拍弦发出短促的切音。"
    : action === "skip" ? "右手空挥，不触弦，保留自然余音。"
    : action === "hold" ? (canHold ? "延长前面的音，不重新拨弦。" : "前面没有可延续的音，请改选动作。")
    : pick ? (selected.length === 4 ? "已选满 4 根弦，先取消一根再更换。" : "可同时拨 1–4 根弦。")
    : ordered.join(" → ") + " 弦";

  return (
    <div className="rh-edit" role="group" aria-label={`编辑第 ${index + 1} 格`}>
      <div className="rh-edit-controls">
        <div className="rh-edit-index">
          <strong>第 {index + 1} 格</strong>
          <small>{beatLabel(index * pattern.stepTicks, pattern.meter)}</small>
        </div>
        <div className="rh-edit-actions">
          {actions.map(([value, symbol, label]) => {
            const disabled = value === "hold" ? !canHold :
              !bass && (value === "pluck" || value === "bass" || value === "up" || value === "down");
            return <button type="button" key={value} disabled={disabled}
              title={disabled && value === "hold" ? "需先扫弦或拨弦，切音后不能延续" : label}
              aria-pressed={action === value} onClick={() => setAction(value)}>
              <b aria-hidden="true">{symbol}</b>{label}
            </button>;
          })}
          <button type="button" className="rh-edit-accent" aria-pressed={!!accent}
            title={canAccent ? "切换重音" : "延续和空挥不能设置重音"}
            disabled={!canAccent} onClick={() => apply({ ...step, accent: !accent })}>
            <b aria-hidden="true">&gt;</b>重音
          </button>
        </div>
        <button type="button" className="rh-edit-clear" aria-label="清空本格"
          title="清空本格，改为空挥" disabled={action === "skip"}
          onClick={() => apply({ action: "skip" })}><Eraser size={14} />清空</button>
      </div>
      <div className="rh-edit-detail">
        {(sweep || pick) && <div className="rh-edit-strings" role="group" aria-label="选择琴弦">
          {strings.map(s => {
            const fret = chord.frets[6 - s];
            const active = selected.includes(s);
            const blocked = fret < 0 || (pick && selected.length >= 4);
            const description = fret < 0 ? "不弹" : fret === 0 ? "空弦" : fret + " 品";
            const removal = active && selected.length === 1 ? "，取消后本格改为空挥" : "";
            return <button type="button" key={s} aria-label={s + " 弦"}
              aria-describedby={controlsId + s} title={s + " 弦 · " + description + removal}
              aria-pressed={active} data-conflict={active && fret < 0} disabled={!active && blocked}
              onClick={() => toggleString(s)}>
              <b>{s}</b><small>{fret < 0 ? "×" : description}</small>
              <span id={controlsId + s} hidden>{description + removal}</span>
            </button>;
          })}
        </div>}
        <div className="rh-edit-info">
          {sweep && <button type="button" aria-pressed={!step.strings} title="随和弦使用全部可弹弦"
            onClick={() => apply({ action, ...(accent ? { accent } : {}) })}>跟随和弦</button>}
          {pick && <strong>已选 {selected.length} / 4</strong>}
          <span role="status" data-conflict={!!conflict.length}>{hint}</span>
        </div>
      </div>
    </div>
  );
}
