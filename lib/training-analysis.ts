import {
  tickSeconds, type Arrangement, type ArrangementEvent, type PlaybackEvent, type PlaybackPlan,
} from "./arrangement";
import {
  analyzeFingering, buildChordTimeline, displayedCue, guideForShapes, type ChordPoint,
} from "./chord-coach";
import type { Chord } from "./chords";
import { landingOffset, landingPriority } from "./landing-priority";
import { buildPickingOrder, picksFor, type PickingOrder } from "./picking-order";

export type TrainingPair = {
  key: string;
  from: ChordPoint;
  to: ChordPoint;
  wraps: boolean;
  stars: number;
  score: number;
  reasons: string[];
  startBpm: number;
  occurrences: number;
};

// A direction and two physical shapes identify a practice item, independently
// of spelling, transposition by capo, repeated sections or regenerated IDs.
function shapeKey(chord: Chord) {
  return chord.frets.join(",") + "/" +
    chord.frets.map((f, i) => f > 0 ? chord.fingers[i] : 0).join(",");
}

export function pairKey(from: Chord, to: Chord): string {
  return shapeKey(from) + ">" + shapeKey(to);
}

// Score only the mechanics of the written shapes here. The same change can
// be much more urgent in a different bar, so each occurrence is timed below.
function shapeDifficulty(from: Chord, to: Chord) {
  const a = analyzeFingering(from), b = analyzeFingering(to);
  if (a.conflict || b.conflict) return null;
  const changed = from.frets.filter((fret, i) =>
    (fret > 0 || to.frets[i] > 0) && (fret !== to.frets[i] ||
      (a.fingers[i] && b.fingers[i] && a.fingers[i] !== b.fingers[i])));
  if (!changed.length) return null;
  const steps = guideForShapes(from, to);
  const held = steps.filter(s => s.action === "hold").length;
  const moves = steps.filter(s => s.action === "move");
  const placed = steps.filter(s => s.action === "place").length;
  const lifted = steps.filter(s => s.action === "release").length;
  const reasons: string[] = [];
  // Up to 32 points for moving, adding and lifting contacts. Where finger
  // numbers are missing use only the change in fret positions.
  const uncertain = a.unknown || b.unknown;
  const wide = moves.some(step =>
    step.from.some(p => step.to.every(q => Math.abs(p.string - q.string) >= 3)));
  const movement = Math.min(32, uncertain ? changed.length * 4 :
    moves.length * 7 + placed * 6 + lifted * 3 + (wide ? 4 : 0));
  const adjusted = moves.length + placed + lifted;
  if (uncertain) reasons.push("指号未全，" + changed.length + " 根弦按位变化");
  else if (adjusted === 1) {
    const step = steps.find(s => s.action !== "hold" && s.action !== "compare")!;
    const finger = ["", "食指", "中指", "无名指", "小指"][step.finger];
    if (step.action !== "move") reasons.push((placed ? "落下" : "松开") + finger);
    else if (step.from[0].string === step.to[0].string)
      reasons.push(finger + "从 " + step.from[0].fret + " 品移到 " + step.to[0].fret + " 品");
    else reasons.push(finger + "从 " + step.from[0].string + " 弦移到 " + step.to[0].string + " 弦");
  } else if (adjusted) reasons.push("调整 " + adjusted + " 根手指");

  // Up to 16 points for changing positions and 16 for a changed barré.
  const low = (chord: Chord) => Math.min(...chord.frets.filter(f => f > 0));
  const distance = Math.abs(low(from) - low(to));
  const shift = !held && Number.isFinite(distance) && distance >= 2 ? distance : 0;
  if (shift) reasons.push("换把约 " + shift + " 品");
  const incoming = b.barres.find(span => !a.barres.some(old =>
    old.finger === span.finger && old.fret === span.fret &&
    old.fromString === span.fromString && old.toString === span.toString));
  const retract = a.barres.length > b.barres.length;
  const barre = incoming ? 11 + incoming.fromString - incoming.toString : retract ? 6 : 0;
  if (incoming) reasons.push(incoming.fret + " 品横按 " + incoming.fromString + "–" + incoming.toString + " 弦");
  else if (retract) reasons.push("收回横按");
  return { score: movement + Math.min(16, shift * 4) + barre, reasons };
}

function timingDifficulty(
  order: PickingOrder, from: ChordPoint, to: ChordPoint, wrapTicks: number, music: Arrangement,
) {
  const previous = picksFor(order, from.startTick, from.endTick).groups;
  const last = previous.at(-1);
  if (!last || !previous.some(pick => pick.notes.some(n => from.chord.frets[6 - n.string] === n.fret)))
    return;
  const { rows } = landingPriority(order, to, from);
  const first = rows[0];
  if (!first || !rows.some(row => row.pick.notes.some(n => to.chord.frets[6 - n.string] === n.fret)) ||
      rows.some(row => row.tasks.some(t => t.kind === "conflict"))) return;

  // Count each left-hand finger once, even for a sweep or several strings
  // covered by the same barré. Held notes and ties add no new deadline.
  const actions = first.tasks.filter(t => t.kind !== "open" && t.kind !== "hold");
  const fingers = new Set(actions.map(t => t.finger).filter(Boolean)).size;
  const attack = fingers > 1 ? "首拨调整 " + fingers + " 根手指" :
    first.pick.notes.length > 1 ? "首拨 " + first.pick.notes.length + " 根弦" :
    actions.some(t => t.kind === "release") && !first.pick.notes[0].fret ?
      "首拨松开 " + first.pick.notes[0].string + " 弦" :
      "首拨第 " + first.pick.notes[0].string + " 弦";
  const ticks = first.pick.tick + wrapTicks - last.tick;
  const seconds = ticks * tickSeconds(music.bpm);
  const offbeat = (first.pick.tick - to.event.bar.startTick) % (music.meter === "6/8" ? 12 : 24) !== 0;
  // 21 points for closely spaced attacks, 3 for subdivisions and 12 for
  // simultaneous hand actions. This measures attack spacing, not free time.
  const score = 21 / (1 + seconds / 0.4) + (offbeat ? 3 : 0) + fingers * 3;
  return { score, reason: "两拨相隔 " + landingOffset(ticks, music.meter) + "，" + attack };
}

/** Rank playable changes in this exact plan. Expand attacks once, then scan
 * the disjoint runs in order. A drill starts in the last bar of a sustained
 * shape and ends in the first bar of its successor, as in the live coach. */
export function analyzeTraining(
  plan: PlaybackPlan, music: Arrangement, capo: number, loop: boolean, order?: PickingOrder,
): TrainingPair[] {
  const points = buildChordTimeline(plan);
  if (points.length < 2) return [];
  const shapes = new Map<string, ReturnType<typeof shapeDifficulty>>();
  const ranked = new Map<string, { pair: TrainingPair; difficulty: number }>();
  // Repeated sections reuse written event objects. A section exit can have a
  // different successor, and a tie from a prior bar can cancel a new attack.
  const repeated = plan.bars.some(b => b.sectionPass > 1) &&
    !plan.events.some(e => e.event.notes?.some(n => n.tieToNext));
  const timingCache = repeated
    ? new Map<ArrangementEvent, { to: ArrangementEvent; timing: ReturnType<typeof timingDifficulty> }>()
    : undefined;
  let cursor = 0, barStart: PlaybackEvent | undefined;
  for (const [i, point] of points.entries()) {
    while (cursor < plan.events.length && plan.events[cursor].startTick < point.endTick) {
      const event = plan.events[cursor++];
      if (event.startTick === event.bar.startTick) barStart = event;
    }
    const wraps = i === points.length - 1;
    if (wraps && !loop) break;
    const next = points[wraps ? 0 : i + 1];
    const wrapTicks = wraps ? plan.totalTicks : 0;
    // Never bridge a rest or an unmarked passage, including the loop seam.
    if (point.endTick !== next.startTick + wrapTicks) continue;
    const key = pairKey(point.chord, next.chord);
    if (!shapes.has(key)) shapes.set(key, shapeDifficulty(point.chord, next.chord));
    const shape = shapes.get(key);
    if (!shape) continue;
    const from = displayedCue({ current: point, wraps }, barStart).current!;
    const to = { ...next, endTick: Math.min(next.endTick, next.event.bar.endTick) };
    order ??= buildPickingOrder(plan, music, capo);
    const cached = timingCache?.get(from.event.event);
    const timing = cached?.to === to.event.event ? cached.timing :
      timingDifficulty(order, from, to, wrapTicks, music);
    if (timingCache && cached?.to !== to.event.event)
      timingCache.set(from.event.event, { to: to.event.event, timing });
    if (!timing) continue;
    const difficulty = shape.score + timing.score;
    const existing = ranked.get(key);
    if (existing) {
      existing.pair.occurrences++;
      if (existing.difficulty >= difficulty) continue;
    }
    const score = Math.max(1, Math.min(100, Math.round(difficulty)));
    const target = Math.round(music.bpm * (0.92 - score * 0.0042));
    ranked.set(key, {
      difficulty,
      pair: {
        key, from, to, wraps, score, stars: Math.ceil(score / 20),
        startBpm: Math.min(music.bpm, Math.max(40, target)),
        reasons: [...shape.reasons, timing.reason],
        occurrences: existing?.pair.occurrences ?? 1,
      },
    });
  }
  return [...ranked.values()].sort((a, b) => b.difficulty - a.difficulty).map(r => r.pair);
}
