import type { Arrangement, PlaybackEvent, PlaybackPlan } from "./arrangement";
import type { Chord } from "./chords";

/** A run of identical chord markings. Times are relative to this playback plan. */
export type ChordPoint = {
  chord: Chord;
  event: PlaybackEvent;
  startTick: number;
  endTick: number;
};

export type ChordCue = {
  current?: ChordPoint;
  next?: ChordPoint;
  remainingTicks?: number;
  wraps: boolean;
};

export function sameChordShape(a: Chord, b: Chord) {
  return a.name === b.name && a.frets.every((fret, i) =>
    fret === b.frets[i] && (fret <= 0 || a.fingers[i] === b.fingers[i]));
}

// Work in playback order, including section repeats and the selected range.
// Neither a rest nor a single-note passage implies the previous chord continues.
export function buildChordTimeline(plan: PlaybackPlan): ChordPoint[] {
  const points: ChordPoint[] = [];
  for (const event of plan.events) {
    const chord = event.event.chord;
    if (!chord) continue;
    const startTick = Math.max(0, event.startTick);
    const endTick = Math.min(plan.totalTicks, event.endTick);
    if (startTick >= endTick) continue;
    const previous = points.at(-1);
    if (previous?.endTick === startTick && sameChordShape(previous.chord, chord)) {
      previous.endTick = endTick;
    } else {
      points.push({ chord, event, startTick, endTick });
    }
  }
  return points;
}

/** Look up a cue on the same tick as the playhead, without scanning the score each frame. */
export function chordCue(
  points: ChordPoint[],
  totalTicks: number,
  tick: number,
  loop: boolean,
): ChordCue {
  if (!points.length || totalTicks <= 0 || tick < 0 || !Number.isFinite(tick))
    return { wraps: false };
  if (loop) tick %= totalTicks;
  if (tick >= totalTicks) return { wraps: false };
  let first = 0, last = points.length;
  while (first < last) {
    const mid = (first + last) >>> 1;
    if (points[mid].startTick <= tick) first = mid + 1;
    else last = mid;
  }
  const previous = points[first - 1];
  const current = previous && tick < previous.endTick ? previous : undefined;
  const wraps = first === points.length && loop;
  let next: ChordPoint | undefined = points[wraps ? 0 : first];
  // A chord held across the loop seam doesn't require a second change.
  // Keep the original point times so a drill can slice the wrapped plan.
  if (wraps && current && sameChordShape(current.chord, points[0].chord)) {
    if (current.endTick === totalTicks && !points[0].startTick) next = points[1];
    if (next === current) next = undefined;
  }
  if (!next) return { current, wraps: false };
  return {
    current, next, wraps,
    remainingTicks: next.startTick + (wraps ? totalTicks : 0) - tick,
  };
}

/** Keep the written start of the selected diagram even when another bar
 * sustains the same shape. A continuous run still has one next change. */
export function displayedCue(cue: ChordCue, firstInBar?: PlaybackEvent): ChordCue {
  const current = cue.current;
  if (!current || !firstInBar ||
      firstInBar.startTick <= current.startTick || firstInBar.startTick >= current.endTick)
    return cue;
  return { ...cue, current: { ...current, event: firstInBar, startTick: firstInBar.startTick } };
}

export function chordGap(cue: ChordCue, first: ChordPoint | undefined, totalTicks: number) {
  if (!cue.current || !cue.next) return false;
  if (!cue.wraps) return cue.current.endTick < cue.next.startTick;
  // When a shape straddles the loop seam, the first run was skipped by
  // chordCue. It is sounding time, not an unmarked passage.
  if (first && cue.next !== first) return first.endTick < cue.next.startTick;
  return cue.current.endTick < totalTicks || cue.next.startTick > 0;
}

type Contact = { string: number; fret: number };
export type FingerStep = {
  action: "hold" | "move" | "release" | "place" | "compare";
  finger: number;
  from: Contact[];
  to: Contact[];
};

export type Barre = {
  finger: number;
  fret: number;
  fromString: number;
  toString: number;
};

export type FingeringAnalysis = {
  fingers: number[];
  barres: Barre[];
  unknown: boolean;
  conflict: boolean;
};

/** Use only marked contacts. A higher fret can sound over a barré, but an
 * open string or lower fret cannot. A muted string gives no such evidence. */
export function analyzeFingering(chord: Chord): FingeringAnalysis {
  const barres: Barre[] = [];
  let unknown = false, conflict = false;
  const fingers = chord.frets.map((fret, i) => {
    if (fret <= 0) return 0;
    const finger = chord.fingers[i] ?? 0;
    if (Number.isInteger(finger) && finger >= 1 && finger <= 4) return finger;
    if (finger === 0) unknown = true;
    else conflict = true;
    return 0;
  });
  // Validate all spans against the same markings, independent of finger order.
  const unresolved = new Set<number>();
  for (let finger = 1; finger <= 4; finger++) {
    const first = fingers.indexOf(finger), last = fingers.lastIndexOf(finger);
    if (first === last) continue;
    const fret = chord.frets[first];
    for (let i = first + 1; i <= last; i++) {
      const otherFret = chord.frets[i], otherFinger = fingers[i];
      if (otherFinger === finger ? otherFret === fret : otherFret > fret) continue;
      unresolved.add(finger);
      if (otherFret < 0 || (otherFret === fret && !otherFinger)) unknown = true;
      else conflict = true;
    }
    if (!unresolved.has(finger))
      barres.push({ finger, fret, fromString: 6 - first, toString: 6 - last });
  }
  return {
    fingers: fingers.map(f => unresolved.has(f) ? 0 : f),
    barres, unknown, conflict,
  };
}

// Strings are stored 6 → 1. Only fretted strings constrain the left hand.
function contacts(chord: Chord, fingering: FingeringAnalysis) {
  const byFinger: Contact[][] = [[], [], [], [], []];
  chord.frets.forEach((fret, i) => {
    if (fret > 0) byFinger[fingering.fingers[i]].push({ string: 6 - i, fret });
  });
  return byFinger;
}

function compare(from: Contact[], to: Contact[]): FingerStep {
  const byString = (a: Contact, b: Contact) => b.string - a.string;
  return { action: "compare", finger: 0, from: from.sort(byString), to: to.sort(byString) };
}

// Keep the all-or-nothing fallback for callers expecting a full comparison.
export function fingerGuide(from: Chord, to: Chord): FingerStep[] {
  return guide(from, to, false);
}

/** Preserve confirmed actions even when other fingers are not marked. */
export function guideForShapes(from: Chord, to: Chord): FingerStep[] {
  return guide(from, to, true);
}

function guide(from: Chord, to: Chord, detailed: boolean): FingerStep[] {
  const a = analyzeFingering(from), b = analyzeFingering(to);
  const start = contacts(from, a), end = contacts(to, b);
  if (!detailed && (start[0].length || end[0].length))
    return [compare(start.flat(), end.flat())];
  const uncertainFrom = [...start[0]], uncertainTo = [...end[0]];
  const steps: FingerStep[] = [];
  for (let finger = 1; finger <= 4; finger++) {
    const held = start[finger].filter(({ string, fret }) =>
      to.frets[6 - string] === fret && b.fingers[6 - string] === finger);
    if (held.length)
      steps.push({ action: "hold", finger, from: held, to: held });
    const changed = (point: Contact) => !held.some(h => h.string === point.string);
    let before = start[finger].filter(changed);
    let after = end[finger].filter(changed);
    if (!before.length && !after.length) continue;
    // Do not call for a lift or placement when an unmarked point on the
    // opposite side could already be using this finger.
    if ((!after.length && end[0].length) || (!before.length && start[0].length)) {
      uncertainFrom.push(...before);
      uncertainTo.push(...after);
      continue;
    }
    if (detailed && held.length) {
      // F#m → F#m7: lifting the little finger exposes the index barré
      // underneath. The index has no extra contact to add or remove.
      const exposed = (other: FingeringAnalysis) => (p: Contact) =>
        !other.barres.some(span => span.finger === finger && span.fret === p.fret &&
          span.fromString >= p.string && p.string >= span.toString);
      before = before.filter(exposed(b));
      after = after.filter(exposed(a));
      if (!before.length && !after.length) continue;
    }
    // Adjusting part of a barré need not lift the entire finger.
    const action = held.length ? "compare" :
      !before.length ? "place" : !after.length ? "release" : "move";
    steps.push({ action, finger, from: before, to: after });
  }
  if (uncertainFrom.length || uncertainTo.length)
    steps.push(compare(uncertainFrom, uncertainTo));
  return steps;
}

/** Round up, never indicating zero before the actual change. */
export function beatCountdown(ticks: number, meter: Arrangement["meter"]): string {
  if (ticks <= 0) return "0 拍";
  const unit = meter === "6/8" ? 12 : 24;
  if (ticks < unit / 4) return "<¼ 拍";
  if (ticks === unit / 4) return "¼ 拍";
  if (ticks <= unit / 3) return "⅓ 拍";
  const halves = Math.ceil(ticks * 2 / unit);
  if (halves % 2 === 0) return halves / 2 + " 拍";
  return (Math.floor(halves / 2) || "") + "½ 拍";
}
