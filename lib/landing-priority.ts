import type { Arrangement } from "./arrangement";
import type { Chord } from "./chords";
import { analyzeFingering, type Barre, type ChordPoint } from "./chord-coach";
import { lastPicks, picksFor, type PickGroup, type PickingOrder } from "./picking-order";

export type LandingTask = {
  kind: "release" | "liftBarre" | "open" | "hold" | "land" | "barre" | "unmarked" | "conflict";
  string: number;
  fret: number;
  finger: number;
  span?: Barre;
  blockedBy?: number;
};
export type LandingRow = {
  offset: number;
  pick: PickGroup;
  tasks: LandingTask[];
};
export type LandingPlan = ReturnType<typeof landingPriority>;
type ShapeWindow = Pick<ChordPoint, "chord" | "startTick" | "endTick">;

export function priorityStrings(chord: Chord, row?: LandingRow) {
  return new Set(row?.pick.notes.flatMap(n =>
    chord.frets[6 - n.string] === n.fret ? [n.string] : []));
}

function covers(span: Barre, string: number) {
  return span.toString <= string && string <= span.fromString;
}

function needsChange(task: LandingTask) {
  return task.kind !== "open" && task.kind !== "hold";
}

/**
 * Work in the selected plan's tick coordinates, not elapsed wall time.
 * A sweep has a right-hand direction but only one left-hand deadline.
 * Use the shape as a reference. A numeric TAB note always overrides it.
 */
export function landingPriority(
  order: PickingOrder,
  target: ShapeWindow,
  prior?: ShapeWindow,
) {
  const { chord, startTick, endTick } = target;
  const { groups, sustained } = picksFor(order, startTick, endTick);
  const previous = prior?.chord;
  const last = prior && lastPicks(order, prior.startTick, prior.endTick);
  const from = previous && analyzeFingering(previous);
  const to = analyzeFingering(chord);
  let occupied = sustained.map(n => ({
    ...n, finger: previous?.frets[6 - n.string] === n.fret ? from?.fingers[6 - n.string] : 0,
  }));
  const contacts = Array.from({ length: 6 }, (_, i) => {
    const fret = last?.[i]?.fret ?? previous?.frets[i] ?? -1;
    return { fret, finger: previous?.frets[i] === fret ? from?.fingers[i] ?? 0 : 0 };
  });
  const activeBarres = new Map(from?.barres.map(b => [b.finger, b]));
  for (const b of activeBarres.values()) {
    if (last?.some(n => n && covers(b, n.string) && n.fret < b.fret)) activeBarres.delete(b.finger);
  }
  let overrides = !!last?.some((n, i) => n && n.fret !== previous?.frets[i]);
  const rows: LandingRow[] = [];
  for (const pick of groups) {
    const tasks: LandingTask[] = [];
    occupied = occupied.filter(n => n.endTick > pick.tick);
    // Read every string against the state *before* this group. Otherwise a
    // reversed sweep could erase a release by moving that finger first.
    for (const note of pick.notes) {
      const { string, fret } = note;
      const i = 6 - string;
      const finger = chord.frets[i] === fret ? to.fingers[i] : 0;
      const before = contacts[i];
      const old = before.finger;
      const base = { string, fret, finger };
      if (chord.frets[i] !== fret) overrides = true;
      // F → Am: removing the ring finger alone would still leave the
      // first-fret barré underneath the open A string.
      const barriers = [...activeBarres.values()].filter(b => covers(b, string) && b.fret > fret);
      // A barré can roll away from an edge, but cannot lift in the middle
      // while both sides of the same finger must continue sounding.
      const pinned = barriers.find(b =>
        occupied.some(n => n.finger === b.finger && n.string < string) &&
        occupied.some(n => n.finger === b.finger && n.string > string));
      if (pinned) {
        const held = occupied.find(n => n.finger === pinned.finger)!;
        tasks.push({ ...base, kind: "conflict", blockedBy: held.string });
        continue;
      }
      for (const b of barriers) {
        if (!tasks.some(t => t.kind === "liftBarre" && t.finger === b.finger))
          tasks.push({ ...base, kind: "liftBarre", finger: b.finger, span: b });
      }
      if (!fret) {
        if (before.fret > 0 && !barriers.some(b => b.finger === old))
          tasks.push({ ...base, kind: "release", finger: old });
        else if (!barriers.length) tasks.push({ ...base, kind: "open" });
        continue;
      }
      if (!finger) {
        tasks.push({ ...base, kind: "unmarked" });
        continue;
      }
      const span = to.barres.find(b => b.finger === finger);
      const active = activeBarres.get(finger);
      const under = active && active.fret === fret && covers(active, string);
      const blocked = occupied.find(n =>
        (n.finger === finger && !(n.fret === fret &&
          ((span && covers(span, n.string)) || (under && covers(active, n.string))))) ||
        (span && covers(span, n.string) && n.fret < span.fret)
      ) ?? (span && pick.notes.find(n => covers(span, n.string) && n.fret < span.fret));
      if (blocked) {
        tasks.push({ ...base, kind: "conflict", blockedBy: blocked.string });
        continue;
      }
      const alreadyPressed = before.fret === fret && before.finger === finger;
      const held = alreadyPressed || under;
      if (old !== finger && before.fret > fret && !barriers.some(b => b.finger === old)) {
        // A newly placed barré cannot sound through a higher contact, e.g. G → F.
        tasks.push({ ...base, kind: "release", finger: old });
      }
      if (span) {
        if (tasks.some(t => t.span === span)) continue;
        const covered = active && active.fret === span.fret &&
          covers(active, span.fromString) && covers(active, span.toString);
        tasks.push({ ...base, span, kind: covered && held ? "hold" : "barre" });
      } else {
        tasks.push({ ...base, kind: held ? "hold" : "land" });
      }
    }
    for (const task of tasks) {
      if (task.kind !== "land" && task.kind !== "barre" && task.kind !== "liftBarre") continue;
      activeBarres.delete(task.finger);
      for (let i = 0; i < contacts.length; i++) {
        if (contacts[i].finger !== task.finger) continue;
        // Rolling off part of a barré can leave a shared contact in place.
        if (task.kind === "liftBarre" && to.fingers[i] === task.finger &&
            chord.frets[i] === contacts[i].fret) continue;
        contacts[i] = { fret: -1, finger: 0 };
      }
    }
    for (const task of tasks) {
      if (task.kind === "barre" && task.span) {
        activeBarres.set(task.finger, task.span);
        for (let s = task.span.fromString; s >= task.span.toString; s--) {
          if (to.fingers[6 - s] === task.finger && contacts[6 - s].fret <= task.fret)
            contacts[6 - s] = { fret: task.fret, finger: task.finger };
        }
      }
    }
    for (const note of pick.notes) {
      const i = 6 - note.string;
      const finger = note.fret === chord.frets[i] &&
        !tasks.some(t => t.kind === "conflict" && t.string === note.string) ? to.fingers[i] : 0;
      contacts[i] = { fret: note.fret, finger };
      occupied.push({ ...note, finger });
    }
    rows.push({ offset: pick.tick - startTick, pick, tasks });
  }
  // Include an open or held first attack even when the first moving finger
  // is only needed on a later subdivision.
  const priorities = rows.filter((r, i) => !i || r.tasks.some(needsChange));
  return { rows, priorities, sustained, overrides };
}

/** Exact subdivisions for deadlines. Unlike the live countdown these must
 * not round off a triplet or a dotted note. */
export function landingOffset(ticks: number, meter: Arrangement["meter"]) {
  const unit = meter === "6/8" ? 12 : 24;
  const whole = Math.floor(ticks / unit);
  const rest = ticks % unit;
  if (!rest) return whole + " 拍";
  let a = unit, b = rest;
  while (b) [a, b] = [b, a % b];
  const fraction = rest / a + "/" + unit / a;
  const glyph: Record<string, string> = {
    "1/2": "½", "1/4": "¼", "3/4": "¾", "1/3": "⅓", "2/3": "⅔",
  };
  return (whole ? whole + (glyph[fraction] ? "" : " ") : "") + (glyph[fraction] ?? fraction) + " 拍";
}
