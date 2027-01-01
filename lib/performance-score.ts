import {
  buildPlaybackAttacks, tickSeconds, type Arrangement, type PlaybackPlan,
} from "./arrangement";

export type ScoreTarget = {
  /** Milliseconds from the start of this pass, excluding the count-in. */
  ms: number;
  bar: number;
  tick: number;
  midi?: number;
  /** Natural harmonics sound above the indicated touch point. */
  harmonicFret?: number;
  strings: number[];
  kind: "single" | "chord" | "mute";
  /** Left-hand changes between this pick and the next can create transients. */
  legatoMs?: number[];
  /** Additional strings sounding without a pick at this very instant. */
  legatoStrings?: number[];
};

export type PlayedNote = { ms: number; hz?: number };

export type PerformanceRow = {
  target: ScoreTarget;
  timing: "onTime" | "early" | "late" | "miss";
  /** Signed error after latency compensation. Positive means late. */
  offsetMs?: number;
  hz?: number;
  cents?: number;
  pitch: "correct" | "wrong" | "unknown" | "skip";
};

export type PerformanceResult = {
  total: number | null;
  rhythm: number | null;
  pitch: number | null;
  expected: number;
  played: number;
  matched: number;
  onTime: number;
  early: number;
  late: number;
  missed: number;
  extra: number;
  pitchExpected: number;
  pitchCorrect: number;
  pitchUnknown: number;
  pitchWrong: number;
  meanOffsetMs: number | null;
  rows: PerformanceRow[];
};

/** One target per gesture, using the player's merged ties, actual frets,
 * section repeats, capo and selection boundaries. A strum's per-string
 * playback delays determine its direction but never create extra targets. */
export function buildScoreTargets(
  plan: PlaybackPlan, music: Arrangement, capo: number, muted: number[] = [],
): ScoreTarget[] {
  if (!plan.totalTicks || !Number.isFinite(music.bpm) || music.bpm <= 0) return [];
  const msPerTick = tickSeconds(music.bpm) * 1000;
  const attacks = buildPlaybackAttacks(plan, music, capo);
  const targets: ScoreTarget[] = [];
  for (let i = 0; i < attacks.length;) {
    const first = attacks[i];
    const tick = first.startTick;
    let end = i + 1;
    while (end < attacks.length && attacks[end].startTick === tick) end++;
    const base = { bar: first.bar.number, tick, ms: tick * msPerTick };
    if (first.technique === "mute") {
      targets.push({ ...base, kind: "mute", strings: [] });
    } else if (end === i + 1 && first.fromMidi === undefined) {
      targets.push({ ...base, kind: "single", strings: [6 - first.stringIndex], midi: first.midi,
        ...(first.technique === "harmonic" ? { harmonicFret: first.fret } : {}) });
    } else {
      const group = attacks.slice(i, end).sort((a, b) => a.delaySeconds - b.delaySeconds);
      const strings = group.filter(n => n.fromMidi === undefined).map(n => 6 - n.stringIndex);
      const legatoStrings = group.filter(n => n.fromMidi !== undefined).map(n => 6 - n.stringIndex);
      if (!strings.length) {
        const previous = targets.at(-1);
        if (previous) (previous.legatoMs ??= []).push(base.ms);
      } else {
        // A simultaneous pluck and slide is polyphonic, even if the player
        // only needs to pick one string. Do not estimate its pitch.
        targets.push({ ...base, kind: "chord", strings, ...(legatoStrings.length ? { legatoStrings } : {}) });
      }
    }
    i = end;
  }
  if (!muted.length) return targets;
  // Standalone rhythm drills still provide a separate percussion track.
  const occupied = new Set(targets.map(t => t.tick));
  let bar = 0;
  for (const tick of [...new Set(muted)].sort((a, b) => a - b)) {
    if (!Number.isInteger(tick) || tick < 0 || tick >= plan.totalTicks || occupied.has(tick)) continue;
    while (bar < plan.bars.length && plan.bars[bar].endTick <= tick) bar++;
    const at = plan.bars[bar];
    if (!at || at.startTick > tick) continue;
    targets.push({ kind: "mute", strings: [], bar: at.number, tick, ms: tick * msPerTick });
  }
  return targets.sort((a, b) => a.tick - b.tick);
}

const byTime = (a: { ms: number }, b: { ms: number }) => a.ms - b.ms;
const maxWindowMs = 150;

// A hammer-on or pull-off may trigger the onset detector. Ignore at most
// one such transient per written change, never a neighbouring picked note.
function withoutLegato(targets: ScoreTarget[], input: PlayedNote[], latency: number) {
  if (!targets.some(t => t.legatoMs?.length)) return input;
  const ignored = new Set<number>();
  let cursor = 0;
  for (const [i, target] of targets.entries()) {
    const changes = target.legatoMs ?? [];
    for (const [j, ms] of changes.entries()) {
      const before = changes[j - 1] ?? target.ms;
      const after = changes[j + 1] ?? targets[i + 1]?.ms ?? Infinity;
      const center = ms + latency;
      const left = center - Math.min(80, (ms - before) / 2);
      const right = center + Math.min(80, (after - ms) / 2);
      while (cursor < input.length && input[cursor].ms <= left) cursor++;
      let closest = cursor;
      while (cursor < input.length && input[cursor].ms < right) {
        if (Math.abs(input[cursor].ms - center) < Math.abs(input[closest].ms - center)) closest = cursor;
        cursor++;
      }
      if (cursor > closest) ignored.add(closest);
    }
  }
  return input.filter((_, i) => !ignored.has(i));
}

/** Closest onset wins within each target's disjoint window. Looking at
 * timing alone for alignment avoids cherry-picking the best-pitched note.
 * After sorting, both cursors advance only forward, even on long pieces. */
export function scorePerformance(
  targets: ScoreTarget[], played: PlayedNote[],
  options: { latencyMs?: number; a4?: number } = {},
): PerformanceResult {
  const { latencyMs = 0, a4 = 440 } = options;
  const latency = Number.isFinite(latencyMs) ? latencyMs : 0;
  const reference = Number.isFinite(a4) && a4 > 0 ? a4 : 440;
  const expected = targets.filter(t => Number.isFinite(t.ms)).sort(byTime);
  const input = withoutLegato(expected, played.filter(n => Number.isFinite(n.ms)).sort(byTime), latency);
  const result: PerformanceResult = {
    total: null, rhythm: null, pitch: null,
    expected: expected.length, played: input.length,
    matched: 0, onTime: 0, early: 0, late: 0, missed: 0, extra: 0,
    pitchExpected: 0, pitchCorrect: 0, pitchUnknown: 0, pitchWrong: 0,
    meanOffsetMs: null, rows: [],
  };
  let cursor = 0, offsets = 0, rhythm = 0, total = 0;
  for (let i = 0; i < expected.length; i++) {
    const target = expected[i];
    const midi = target.kind === "single" ? target.midi : undefined;
    if (midi !== undefined) result.pitchExpected++;

    const previous = expected[i - 1];
    const left = Math.min(maxWindowMs, (target.ms - (previous?.legatoMs?.at(-1) ?? previous?.ms ?? -Infinity)) / 2);
    const halfGap = ((target.legatoMs?.[0] ?? expected[i + 1]?.ms ?? Infinity) - target.ms) / 2;
    const right = Math.min(maxWindowMs, halfGap);
    const center = target.ms + latency;
    let best: PlayedNote | undefined;
    while (cursor < input.length && input[cursor].ms <= center + right) {
      const note = input[cursor];
      // At an exact midpoint, give the next target a chance if this one
      // already has a closer onset.
      if (best && note.ms === center + halfGap) break;
      cursor++;
      if (note.ms < center - left) continue;
      if (!best || Math.abs(note.ms - center) < Math.abs(best.ms - center)) best = note;
    }
    if (!best) {
      result.missed++;
      result.rows.push({ target, timing: "miss", pitch: "skip" });
      continue;
    }
    result.matched++;
    const offsetMs = best.ms - center;
    offsets += offsetMs;
    const window = offsetMs < 0 ? left : right;
    const error = Math.abs(offsetMs);
    const full = window / 3;
    const timing = error <= full ? "onTime" : offsetMs < 0 ? "early" : "late";
    result[timing]++;
    const credit = timing === "onTime" ? 1 : Math.max(0, (window - error) / (window - full));
    rhythm += credit;

    const row: PerformanceRow = { target, timing, offsetMs, pitch: "skip" };
    if (midi !== undefined) {
      if (best.hz !== undefined && Number.isFinite(best.hz) && best.hz > 0) {
        row.hz = best.hz;
        row.cents = 1200 * Math.log2(best.hz / reference) - 100 * (midi - 69);
        // Keep the inclusive half-semitone boundary stable under log2 rounding.
        if (Math.abs(row.cents) <= 50 + 1e-8) {
          row.pitch = "correct";
          result.pitchCorrect++;
        } else {
          row.pitch = "wrong";
          result.pitchWrong++;
        }
      } else {
        row.pitch = "unknown";
        result.pitchUnknown++;
      }
      total += credit * 0.6 + (row.pitch === "correct" ? 0.4 : 0);
    } else {
      total += credit;
    }
    result.rows.push(row);
  }
  result.extra = input.length - result.matched;
  if (result.matched) result.meanOffsetMs = offsets / result.matched;
  if (expected.length && input.length) {
    // Missed notes earn no credit. Extra onsets increase the denominator
    // so repeatedly picking throughout a rest cannot produce a perfect run.
    const attempts = expected.length + result.extra;
    result.total = Math.round(100 * total / attempts);
    result.rhythm = Math.round(100 * rhythm / attempts);
    if (result.pitchExpected) {
      result.pitch = Math.round(100 * result.pitchCorrect / result.pitchExpected);
    }
  }
  return result;
}
