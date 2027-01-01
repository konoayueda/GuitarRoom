"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Arrangement } from "@/lib/arrangement";
import { isLinkedTechnique, techniqueMarks, techniqueNames } from "@/lib/guitar-expression";
import { landingOffset, type LandingTask, type LandingRow, type LandingPlan } from "@/lib/landing-priority";
import type { PickGroup } from "@/lib/picking-order";

const names = ["", "食指", "中指", "无名指", "小指"];
const strokes = { down: "下扫", up: "上扫", pluck: "同拨" };

function taskText(task: LandingTask) {
  const { finger, fret, string, span } = task;
  const where = string + " 弦 " + fret + " 品";
  switch (task.kind) {
    case "open": return "拨 " + string + " 弦空弦";
    case "liftBarre": return names[finger] + "横按让开 " + string + " 弦";
    case "release":
      if (fret) return "松开 " + string + " 弦" + (names[finger] || "高品按指");
      return (finger ? "松开" + names[finger] : "放开 " + string + " 弦") +
        "，" + string + " 弦弹空弦";
    case "barre": return names[finger] + "横按 " + fret + " 品" +
      (span ? "（" + span.fromString + " 至 " + span.toString + " 弦）" : "");
    case "land": return names[finger] + "按 " + where;
    case "hold": return names[finger] + "保持 " + where;
    case "unmarked": return "按谱弹 " + where;
    case "conflict": return "保留 " + task.blockedBy + " 弦发声，" +
      (fret ? where : string + " 弦空弦") + " 需核对指法";
  }
}

function kind(group: PickGroup) {
  const linked = group.notes.find(n => isLinkedTechnique(n.technique))?.technique;
  if (linked) return group.notes.length === 1 ? techniqueNames[linked] : "含连奏";
  if (group.notes.some(n => n.technique === "harmonic")) return "泛音";
  return group.notes.length > 1 ? strokes[group.stroke] : "单拨";
}

function strings(group: PickGroup) {
  return group.notes.map(n => n.string + (n.technique ? techniqueMarks[n.technique] : ""))
    .join(group.stroke === "pluck" ? " + " : " → ");
}

function rowText(row: LandingRow, brief = false) {
  const legato = row.pick.notes.filter(n => isLinkedTechnique(n.technique));
  const harmonics = row.pick.notes.filter(n => n.technique === "harmonic");
  if ((legato.length || harmonics.length) && !row.tasks.some(t => t.kind === "conflict")) {
    const picked = row.pick.notes.filter(n => !isLinkedTechnique(n.technique) && n.technique !== "harmonic");
    return [
      ...(picked.length ? ["拨 " + picked.map(n => n.string).join("、") + " 弦"] : []),
      ...harmonics.map(n => "轻触 " + n.string + " 弦 " + n.fret + " 品泛音"),
      ...legato.map(n => n.string + " 弦" + techniqueNames[n.technique!] + "到" + (n.fret ? n.fret + " 品" : "空弦")),
    ].join("，") + (legato.length ? "，连奏弦不重拨" : "");
  }
  const changes = row.tasks.filter(t => t.kind !== "hold" && t.kind !== "open");
  if (brief && row.pick.notes.length > 1) {
    if (changes.some(t => t.kind === "conflict")) return "延音与换指冲突，展开核对";
    return kind(row.pick) + "前一起准备 " + row.pick.notes.map(n => n.string).join("、") + " 弦";
  }
  // Simultaneous notes share one deadline. Do not tell the player to lift
  // a finger after moving it elsewhere just because of the sweep direction.
  const lifts = changes.filter(t => t.kind === "release" || t.kind === "liftBarre");
  const rest = changes.filter(t => !lifts.includes(t));
  const needed = lifts.filter(t => !t.fret || !t.finger ||
    !rest.some(other => other.kind === "land" && other.finger === t.finger));
  if (!changes.length) return row.tasks.map(taskText).join("，");
  return [...needed, ...rest].map(t => {
    if (t.kind === "land" && lifts.some(lift => lift.finger === t.finger))
      return names[t.finger] + "移到 " + t.string + " 弦 " + t.fret + " 品";
    if (t.kind === "liftBarre" && !t.fret &&
        !lifts.some(lift => lift.kind === "release" && lift.string === t.string))
      return taskText(t) + "，弹空弦";
    return taskText(t);
  }).join("，");
}

export function shortPriority(plan: LandingPlan, meter: Arrangement["meter"]) {
  const first = plan.priorities[0];
  if (!first) return plan.sustained.length ? "延音继续，无需重拨" : "此处没有新的吉他起音";
  return (first.offset ? "+" + landingOffset(first.offset, meter) + " " : "") + rowText(first, true);
}

export function groupAt(rows: LandingRow[], tick: number) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (rows[i].pick.tick <= tick) lo = i + 1;
    else hi = i;
  }
  return lo - 1;
}

type Props = {
  plan: LandingPlan;
  meter: Arrangement["meter"];
  current: boolean;
  choose: (current: boolean) => void;
  both: boolean;
  live: boolean;
  active: number;
  muted: boolean;
};

export default function PickingGuide({ plan, meter, current, choose, both, live, active, muted }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const { rows, priorities, sustained, overrides } = plan;
  const count = Math.ceil(rows.length / 8);
  const shownPage = !live ? Math.max(0, Math.min(page, count - 1)) : Math.floor(Math.max(0, active) / 8);
  const start = !live && expanded ? shownPage * 8 : Math.max(0, active);
  const first = rows[start];
  const picks = rows.slice(start, start + 8);
  const different = picks.some(g => g.pick.notes.length > 1);
  const summary = different ? [first] : picks;
  const hints = live && start > 0 ? [first] : priorities.slice(0, 2);
  return (
    <section className="picking-guide" aria-label="拨弦顺序与落指优先级"
      data-target={current ? "current" : "next"} data-pick-index={active}>
      <div className="picking-heading">
        <strong>拨弦顺序</strong>
        {both ? <div role="group" aria-label="查看和弦拨弦顺序">
          {[true, false].map(side => (
            <button type="button" key={String(side)} aria-pressed={current === side}
              onClick={() => { choose(side); setPage(0); }}>
              {side ? "当前" : "下一"}
            </button>
          ))}
        </div> : <span>{current ? "当前和弦" : "下一和弦"}</span>}
        {rows.length > 0 && <button type="button" className="pick-more"
          aria-label={expanded ? "收起逐拍详情" : "展开逐拍详情"} aria-expanded={expanded}
          onClick={() => { setPage(0); setExpanded(!expanded); }}>
          {expanded ? "收起" : "逐拍"}<ChevronDown size={13}/>
        </button>}
      </div>
      {first && (
        <div className="pick-sequence" data-stroke={first.pick.stroke}>
          <span>{first.pick.notes.length > 1 ? kind(first.pick) : "弦序"}</span>
          {summary.map((row, i) => (
            <span key={row.pick.tick} data-first={i === 0}>
              {i > 0 && <span aria-hidden="true">→</span>}
              <b>{strings(row.pick)}</b>
            </span>
          ))}
          {start + summary.length < rows.length && <span>…</span>}
        </div>
      )}
      {muted && <p>仅播放唱音。下方仍按吉他声部提示。</p>}
      {sustained.length > 0 && <p>{sustained.map(n => n.string).join("、")} 弦延音，进入时不重拨。</p>}
      {!first && !sustained.length && <p>此处没有吉他起音，按谱等待。</p>}
      {overrides && <p>手写音与指型图不同，按谱面品位弹奏。</p>}
      {first && expanded && count > 1 && (
        <div className="pick-page">
          {!live && <button type="button" disabled={!shownPage}
            onClick={() => setPage(shownPage - 1)}>上一页</button>}
          <span>{shownPage + 1} / {count}</span>
          {!live && <button type="button" disabled={shownPage + 1 === count}
            onClick={() => setPage(shownPage + 1)}>下一页</button>}
        </div>
      )}
      {first && <div className="pick-timing" data-details={expanded}>
        {(expanded ? rows.slice(shownPage * 8, shownPage * 8 + 8) : hints).map(row =>
          <div className="pick-row" data-active={row === rows[active]} key={row.pick.tick}>
            <b>{row.offset ? "+" + landingOffset(row.offset, meter) : "换入时"}</b>
            <div>
              {expanded && <span>{kind(row.pick)} · {strings(row.pick)} 弦</span>}
              {row.pick.notes.length > 1 && <strong>一起准备</strong>}
              {rowText(row)}
            </div>
          </div>,
        )}
      </div>}
    </section>
  );
}
