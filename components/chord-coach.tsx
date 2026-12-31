"use client";

import { useMemo, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, ChevronsUpDown, Hand, Repeat2, X } from "lucide-react";
import { barTicks, beatLabel, type Arrangement } from "@/lib/arrangement";
import {
  analyzeFingering, beatCountdown, guideForShapes, sameChordShape,
  type ChordPoint, type FingerStep,
} from "@/lib/chord-coach";
import type { useGuidedPlayer } from "@/hooks/use-guided-player";
import { ChordDiagram } from "./chord-transition";
import { landingPriority, priorityStrings } from "@/lib/landing-priority";
import PickingGuide, { groupAt, shortPriority } from "./picking-guide";
import FingerDemo from "./finger-demo";

type Props = ReturnType<typeof useGuidedPlayer>["panel"];
const fingers = ["", "食指", "中指", "无名指", "小指"];
const actions = { hold: "保持", move: "移动", release: "松开", place: "落指", compare: "对照" };

function location(points: FingerStep["from"]) {
  return points.map(p => p.string + " 弦 " + p.fret + " 品").join("、");
}

function movement(step: FingerStep) {
  const from = location(step.from);
  const to = location(step.to);
  if (step.action === "hold") return from;
  if (step.action === "compare" && step.finger) {
    if (!to) return "松开 " + from;
    if (!from) return "补按 " + to;
  }
  if (step.action === "move" || step.action === "compare")
    return (from || "无按弦") + " → " + (to || "无按弦");
  return from || to;
}

function Diagram({ point, meter, held, next, priority }: {
  point?: ChordPoint;
  meter: Arrangement["meter"];
  held: Set<number>;
  next?: boolean;
  priority?: Set<number>;
}) {
  if (!point) return (
    <div className="coach-shape coach-empty">
      <span>{next ? "没有下一和弦" : "此处未标和弦"}</span>
      <strong>—</strong>
    </div>
  );
  const { chord, event } = point;
  const shape = analyzeFingering(chord);
  const beat = beatLabel(event.startTick - event.bar.startTick, meter);
  return (
    <div className="coach-shape" data-side={next ? "next" : "current"}>
      <span>{next ? "下一和弦" : "当前和弦"}</span>
      <strong title={chord.name}>{chord.name}</strong>
      <ChordDiagram frets={chord.frets} fingers={shape.fingers} held={held} small
        barres={shape.barres} priority={priority} />
      <span>第 {event.bar.number} 小节 · {beat}</span>
    </div>
  );
}

export default function ChordCoach({
  cue, meter, capo, outside, playing, counting, pass, gap, order, tick, prior, muted,
  drill, canDrill, enterDrill, leaveDrill,
  hasBefore, hasAfter, browse, expanded, setExpanded,
}: Props) {
  const { current, next, remainingTicks, wraps } = cue;
  const from = current?.chord;
  const to = next?.chord;
  const [viewCurrent, setViewCurrent] = useState(false);
  const inspectCurrent = !!current && (!next || viewCurrent);
  const target = inspectCurrent ? current : next;
  const targetChord = target?.chord;
  const startTick = target?.startTick, endTick = target?.endTick;
  const previous = inspectCurrent ? prior : gap ? undefined : current;
  const before = previous?.chord, beforeStart = previous?.startTick, beforeEnd = previous?.endTick;
  const landing = useMemo(() => order && targetChord && startTick !== undefined && endTick !== undefined
    ? landingPriority(order, { chord: targetChord, startTick, endTick },
      before && beforeStart !== undefined && beforeEnd !== undefined
        ? { chord: before, startTick: beforeStart, endTick: beforeEnd } : undefined)
    : undefined, [order, targetChord, startTick, endTick, before, beforeStart, beforeEnd]);
  const live = playing && !counting && inspectCurrent;
  const active = live && landing ? groupAt(landing.rows, tick) : 0;
  const priority = landing && targetChord ? priorityStrings(targetChord, landing.rows[active]) : undefined;
  const steps = useMemo(() => from && to ? guideForShapes(from, to) : [], [from, to]);
  const conflict = (from && analyzeFingering(from).conflict) || (to && analyzeFingering(to).conflict);
  const held = useMemo(() => new Set(steps.filter(s => s.action === "hold")
    .flatMap(s => s.from.map(p => 6 - p.string))), [steps]);
  const primary = steps.find(s => s.action === "move") ??
    steps.find(s => s.action !== "hold") ?? steps[0];
  const noFingers = steps.some(s => !s.finger);
  const repeat = !!(from && to && sameChordShape(from, to));
  const beats = remainingTicks !== undefined ? beatCountdown(remainingTicks, meter) : "";
  const unit = meter === "6/8" ? 12 : 24;
  const label = counting ? "预备拍" : !to ? "没有下一和弦"
    : !from || repeat ? "距离进入" : wraps ? "下一遍换指" : "距离换指";
  const notice = !from ? (to ? "等待下一处和弦标记" : "已过最后一个和弦")
    : !to ? (hasBefore ? "可回到前一处，练习如何换到这个和弦。" : "再选一个含不同指型的小节，即可练习换指。")
      : gap ? "中间有未标和弦的拍点，按谱松指。"
      : repeat ? "下一处沿用相同指型。" : !primary ? "两组按法都没有按弦点。" : "";
  const compact = landing && !inspectCurrent ? shortPriority(landing, meter)
    : !from || !to || !primary || repeat ? notice
    : gap ? "中间有未标和弦的拍点，按谱松指。"
    : !primary.finger ? "指号未标，展开对照弦品"
    : fingers[primary.finger] + " · " + (primary.action === "move" ? "" : actions[primary.action]) + " " + movement(primary);
  const button = drill ? (
    <button className="coach-end" type="button" onClick={leaveDrill}>
      <X size={16} />退出专项
    </button>
  ) : (
    <button className="coach-start" type="button" onClick={enterDrill}
      disabled={!canDrill || counting} title="按谱面节奏循环这两个和弦">
      <Repeat2 size={16} />专项循环
    </button>
  );
  return (
    <aside aria-label="换指指导" className="chord-coach"
      data-expanded={expanded} data-drill={drill}
      data-current={from?.name ?? ""} data-next={to?.name ?? ""}>
      <div className="coach-strip">
        <button type="button" className="coach-expand" aria-label="展开换指详情"
          aria-expanded={expanded} onClick={() => setExpanded(true)}>
          <span className="coach-line">
            <strong>{from?.name ?? "—"}</strong>
            <ArrowRight size={14} />
            <strong>{to?.name ?? "—"}</strong>
            <span>{counting ? "预备拍" : to ? beats + " 后" : "本段末尾"}</span>
            <ChevronsUpDown size={14} />
          </span>
          <span className="coach-summary">{compact}</span>
        </button>
        {button}
      </div>
      <div className="coach-detail">
        <div className="coach-heading">
          <Hand size={17} />
          <h2>{drill ? "换指专项" : "换指指导"}</h2>
          {drill ? <span>{playing ? "第 " + pass + " 遍" : "已停止"}</span> : outside ? <span>选段外预览</span>
            : playing ? <span>跟随播放</span> : capo > 0 ? <span>Capo {capo}</span> : null}
          <button type="button" className="coach-collapse" aria-label="收起换指详情"
            onClick={() => setExpanded(false)}><X size={18} /></button>
        </div>
        <div className="coach-content" key={drill ? "drill" : "read"}>
          <div className="coach-pair">
            <Diagram point={current} meter={meter} held={held} priority={inspectCurrent ? priority : undefined} />
            <ArrowRight className="coach-arrow" size={19} />
            <Diagram point={next} meter={meter} held={held} next priority={!inspectCurrent ? priority : undefined} />
          </div>
          <div className="coach-clock" data-soon={!counting && !!to && (remainingTicks ?? 0) <= unit}>
            <span>{label}</span>
            {!counting && remainingTicks !== undefined && remainingTicks <= barTicks(meter) &&
              <div className="coach-pulse" aria-hidden="true">
                {Array.from({ length: barTicks(meter) / unit }, (_, i) => (
                  <i key={i} data-lit={remainingTicks > i * unit} />
                ))}
              </div>}
            <strong>{counting ? (from ? "先按 " + from.name : "准备进入") : to ? beats : ""}</strong>
          </div>
          {landing && <PickingGuide plan={landing} meter={meter} current={inspectCurrent}
            choose={setViewCurrent} both={!!from && !!to} muted={muted}
            live={live} active={active} />}
          {conflict && <p className="coach-note">指号与弦品有冲突，标问号的位置请核对指法。</p>}
          {notice && <p className="coach-note">{notice}</p>}
          {from && to && !gap && !repeat && <FingerDemo from={from} to={to} />}
          {steps.length > 0 && (
            <div className="coach-steps" aria-label="手指动作">
              {(landing?.overrides || !!landing?.sustained.length) &&
                <p className="coach-note">下方为和弦指型对照，实际落指以逐拍提示为准。</p>}
              {steps.map((step, i) => (
                <div key={i} className="coach-step" data-action={step.action}>
                  <span>{gap && step.action === "hold" ? "同位" : actions[step.action]}</span>
                  <div>
                    {step.finger > 0 && <b>{fingers[step.finger]}</b>}
                    <span>{movement(step)}</span>
                  </div>
                </div>
              ))}
              {noFingers && !conflict && <p className="coach-note">指号未标全，未知处仅对照弦和品。</p>}
            </div>
          )}
        </div>
        <div className="coach-bottom">
          {!drill && <>
            <button type="button" aria-label="上一个和弦" title="上一个和弦"
              disabled={playing || !hasBefore} onClick={() => browse(-1)}><ChevronLeft size={18}/></button>
            <button type="button" aria-label="下一个和弦" title="下一个和弦"
              disabled={playing || !hasAfter} onClick={() => browse(1)}><ChevronRight size={18}/></button>
          </>}
          {button}
        </div>
      </div>
    </aside>
  );
}
