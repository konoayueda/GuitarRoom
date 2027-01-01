import type { Arrangement } from "./arrangement";
import {
  recognitionBeatCount as slots, type RecognizedBar, type RecognizedNote,
} from "./recognition";

type Meter = Arrangement["meter"];
type Grid = 8 | 16;
type Timing = "spacing" | "even";
type Column = { position: number; notes: RecognizedNote[] };

// Use the glyph centre, not its left edge (the tab may stack 1 and 12).
// Bound the entire cluster's width so that a run of nearby glyphs cannot
// chain into one chord. Two attacks on the same string are never one column.
function columnsFor(bar: RecognizedBar, meter: Meter) {
  if (!(bar.w > 0)) return [];
  const located = bar.notes.filter(n => !n.manual).map(note => ({
    note, position: (note.x + note.w / 2 - bar.x) / bar.w,
  })).filter(n => n.position >= 0 && n.position < 1)
    .sort((a, b) => a.position - b.position);
  const columns: Column[] = [];
  let left = 0;
  for (const { position, note } of located) {
    const last = columns.at(-1);
    const tolerance = Math.min(0.4 / slots(meter, 16),
      Math.max(0.008, (note.w + (last?.notes[0].w ?? 0)) * 0.25 / bar.w));
    if (!last || position - left > tolerance ||
        last.notes.some(n => n.stringIndex === note.stringIndex)) {
      columns.push({ position, notes: [note] });
      left = position;
    } else {
      last.notes.push(note);
      last.position += (position - last.position) / last.notes.length;
    }
  }
  return columns;
}

// Express horizontal distances in eighth notes, including when the user
// requests a finer grid. Allow a small variation in printed bar margins.
// A later first glyph may follow a rest, so don't always force it to beat 1.
function bySpacing(columns: Column[], meter: Meter, grid: Grid) {
  const eighths = slots(meter, 8), limit = slots(meter, grid);
  const first = (columns[0]?.position ?? 0) * eighths;
  let start = first <= 1.05 ? 0 : Math.min(eighths - 1, Math.floor(first + 0.08));
  // Infer a leading sixteenth rest only with evidence of *both* phases
  // of a centred sixteenth grid. Otherwise wide margins can move every
  // note in an ordinary eighth-note bar by half a slot.
  if (grid === 16 && Math.abs(first % 1 - 0.75) < 0.08 &&
      columns.some(c => Math.abs((c.position * eighths) % 1 - 0.25) < 0.08)) {
    start = Math.floor(first) + 0.5;
  }
  const ratio = grid / 8;
  let cost = Infinity, ticks: (number | null)[] = [];
  for (let i = -6; i <= 6; i++) {
    const scale = 1 + i * 0.02;
    const occupied = new Map<number, { index: number; error: number }>();
    const trial: (number | null)[] = Array(columns.length).fill(null);
    let error = (scale - 1) ** 2 * columns.length;
    for (const [index, column] of columns.entries()) {
      const location = start + (column.position * eighths - first) * scale;
      const tick = Math.round(location * ratio);
      const delta = Math.abs(location - tick / ratio);
      const other = occupied.get(tick);
      error += delta * delta;
      if (tick >= limit || other) {
        // Do not pack colliding positions into the next free beat. Only
        // the closest column gets this slot, leaving the other for review.
        error += 1;
        if (!other || other.error <= delta) continue;
        trial[other.index] = null;
      }
      occupied.set(tick, { index, error: delta });
      trial[index] = tick;
    }
    if (error < cost) {
      cost = error;
      ticks = trial;
    }
  }
  return { ticks, cost };
}

function applyTiming(
  bar: RecognizedBar, meter: Meter, grid: Grid,
  placement?: { timing: Timing; columns: Column[]; ticks: (number | null)[] },
): RecognizedBar {
  const limit = slots(meter, grid);
  const convert = (tick: number | null) => {
    if (tick === null) return null;
    const value = tick * grid / (bar.grid ?? 8);
    return Number.isInteger(value) && value >= 0 && value < limit ? value : null;
  };
  const assigned = new Map<string, number | null>();
  const manual = new Set(bar.notes.filter(n => n.manual).map(n => n.stringIndex + ":" + convert(n.tick)));
  placement?.columns.forEach(({ notes }, i) => {
    const tick = placement.ticks[i];
    for (const note of notes) {
      assigned.set(note.id, manual.has(note.stringIndex + ":" + tick) ? null : tick);
    }
  });
  const moved = new Map<number, number | null>();
  const notes = bar.notes.map(note => {
    const tick = note.manual || !placement ? convert(note.tick) : assigned.get(note.id) ?? null;
    if (note.tick !== null) {
      // Chord labels are anchored to attacks in the OCR result. If a
      // previously simultaneous attack splits, its anchor is ambiguous.
      const previous = moved.get(note.tick);
      moved.set(note.tick, previous === undefined || previous === tick ? tick : null);
    }
    return { ...note, tick };
  });
  const chordChanges = bar.chordChanges?.map(change => {
    const tick = change.tick !== null && moved.has(change.tick)
      ? moved.get(change.tick)! : convert(change.tick);
    return { ...change, tick: tick === 0 ? null : tick };
  });
  return {
    ...bar, grid, timing: placement?.timing ?? bar.timing,
    notes, chordChanges, rhythmConfirmed: false, notesConfirmed: false,
  };
}

/** Keep edits at the exact same musical time. Off-grid events stay pending. */
export function resizeBarGrid(bar: RecognizedBar, meter: Meter, grid: Grid) {
  return applyTiming(bar, meter, grid);
}

/** Explicitly recompute the source attacks, retaining any hand-added notes. */
export function retimeBar(bar: RecognizedBar, meter: Meter, grid: Grid, timing: Timing) {
  const columns = columnsFor(bar, meter);
  const limit = slots(meter, grid);
  const ticks = timing === "spacing" ? bySpacing(columns, meter, grid).ticks :
    columns.map((_, i) => columns.length > limit ? null : Math.floor(i * limit / columns.length));
  return applyTiming(bar, meter, grid, { timing, columns, ticks });
}

/** Prefer the simpler grid unless the finer one resolves a collision or a
 * sizeable spacing discrepancy. This estimates onsets only, not durations. */
export function inferTabTiming(bar: RecognizedBar, meter: Meter) {
  const columns = columnsFor(bar, meter);
  const coarse = bySpacing(columns, meter, 8), fine = bySpacing(columns, meter, 16);
  const grid = columns.length > slots(meter, 8) || coarse.cost - fine.cost > 0.09 ? 16 : 8;
  return applyTiming(bar, meter, grid, {
    timing: "spacing", columns, ticks: (grid === 8 ? coarse : fine).ticks,
  });
}
