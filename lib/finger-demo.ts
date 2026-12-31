import { analyzeFingering, guideForShapes } from "./chord-coach";
import type { Chord } from "./chords";

// One finger occupies a single point or a span at one fret. Strings use
// guitar numbering, with the 6th string at the left of the drawing.
type Grip = { bass: number; treble: number; fret: number };
type Marker = Grip & { finger: number };
type Track = {
  finger: number;
  action: "hold" | "move" | "release" | "place" | "adjust";
  anchor?: number;
  from: Grip;
  to: Grip;
};
type Stage = { at: number; label: string; detail: string };
const names = ["", "食指", "中指", "无名指", "小指"];

function shape(chord: Chord) {
  const analysis = analyzeFingering(chord);
  const known = new Map<number, Grip>();
  const unpaired: Marker[] = [];
  chord.frets.forEach((fret, i) => {
    if (fret <= 0) return;
    const finger = analysis.fingers[i];
    const point = { bass: 6 - i, treble: 6 - i, fret };
    if (!finger) unpaired.push({ ...point, finger: 0 });
    else if (!known.has(finger)) known.set(finger, point);
  });
  for (const b of analysis.barres)
    known.set(b.finger, { bass: b.fromString, treble: b.toString, fret: b.fret });
  return { known, unpaired };
}

function fretsForPair(a: Chord, b: Chord) {
  const used = [...new Set([...a.frets, ...b.frets].filter(f => f > 0))].sort((x, y) => x - y);
  const high = used.at(-1) ?? 1;
  const low = high <= 5 ? 1 : Math.min(21, used[0]);
  // Distant positions share one coordinate system. A dashed fret marks
  // omitted rows, without inventing or renumbering either endpoint.
  if (high - low >= 6) return used;
  return Array.from({ length: Math.max(4, high - low + 1) }, (_, i) => low + i);
}

function location(g: Grip) {
  const strings = g.bass === g.treble ? g.bass : `${g.bass}–${g.treble}`;
  return `${strings} 弦 ${g.fret} 品`;
}

export function makeFingerDemo(from: Chord, to: Chord) {
  const before = shape(from), after = shape(to);
  const steps = guideForShapes(from, to);
  const tracks: Track[] = [];
  for (let finger = 1; finger <= 4; finger++) {
    const start = before.known.get(finger), end = after.known.get(finger);
    const held = steps.find(s => s.finger === finger && s.action === "hold");
    const action = steps.find(s => s.finger === finger && s.action !== "hold") ?? held;
    if (!action) {
      // A known point opposite a missing finger is not proof of a lift.
      if (start) before.unpaired.push({ ...start, finger });
      if (end) after.unpaired.push({ ...end, finger });
      continue;
    }
    if (!start && !end) continue;
    tracks.push({
      finger, action: action.action === "compare" ? "adjust" : action.action,
      anchor: action.action === "compare" ? held?.from[0].string : undefined,
      from: start ?? end!, to: end ?? start!,
    });
  }
  const group = (kind: Track["action"]) =>
    tracks.filter(t => t.action === kind).map(t => names[t.finger]).join("、");
  const keep = group("hold"), lift = group("release"), land = group("place");
  const move = group("move"), adjust = group("adjust");
  const travel = tracks.filter(t => t.action === "move" || t.action === "adjust");
  const uncertain = !!(before.unpaired.length || after.unpaired.length);
  const animated = !!(travel.length || lift || land);
  const stages: Stage[] = [{
    at: 0, label: "起手",
    detail: keep ? keep + "保持原位" : uncertain ? "对照起始弦品" : "先按好起始和弦",
  }];
  if (lift) stages.push({ at: 0.3, label: "松开", detail: "松开" + lift });
  if (travel.length) {
    const t = travel[0];
    stages.push({
      at: 0.55, label: adjust ? "调整" : "移动",
      detail: travel.length === 1
        ? names[t.finger] + " " + location(t.from) + " → " + location(t.to)
        : [move && move + "移位", adjust && adjust + "调整横按"]
          .filter(Boolean).join("，"),
    });
  }
  stages.push({
    at: 1, label: "到位",
    detail: land ? "落下" + land : uncertain ? "对照目标弦品" :
      animated ? "检查目标和弦的按弦位置" : "按弦位置无需变动",
  });
  return {
    rows: fretsForPair(from, to), tracks, stages, uncertain, animated,
    before: before.unpaired, after: after.unpaired,
  };
}

export type FingerDemoPlan = ReturnType<typeof makeFingerDemo>;

// The demonstration has its own progress, independent of the score's tempo.
// An adjusting barré moves its ends separately so the overlap remains down.
const smooth = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
export const stringX = (string: number) => 44 + (6 - string) * 36;
export const fretY = (row: number) => 40 + row * 30;

export function demoPose(rows: number[], track: Track, progress: number) {
  const { action, from, to } = track;
  const t = smooth((progress - 0.22) / 0.66);
  const mix = (a: number, b: number) => a + (b - a) * t;
  const strength = action === "release" ? 1 - smooth((progress - 0.06) / 0.24)
    : action === "place" ? smooth((progress - 0.68) / 0.29) : 1;
  const lift = action === "move" ? 4 * t * (1 - t) : 0;
  const a = fretY(rows.indexOf(from.fret)), b = fretY(rows.indexOf(to.fret));
  return {
    anchorX: track.anchor ? stringX(track.anchor) : undefined,
    x1: stringX(mix(from.bass, to.bass)),
    x2: stringX(mix(from.treble, to.treble)),
    // Bow away from the arrival row and the held dots on it.
    y: mix(a, b) + (a > b ? 1 : -1) * 12 * lift,
    strength,
    radius: 11 * (0.6 + 0.4 * strength) - 1.6 * lift,
  };
}
