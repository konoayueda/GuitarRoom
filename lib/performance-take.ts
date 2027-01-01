import { tickSeconds, type PlaybackPlan, type Arrangement } from "./arrangement";
import { countInPlan, scheduleCountInClick, type CountInBars } from "./count-in";
import { scorePerformance, type PlayedNote, type ScoreTarget } from "./performance-score";
import type { MicFrame } from "./microphone";

export type PerformancePiece = {
  scoreId: string;
  label: string;
  plan: PlaybackPlan;
  music: Arrangement;
  bpm: number;
  capo: number;
  countIn: CountInBars;
  muted?: number[];
};

export type TakeOptions = {
  countIn: CountInBars; click: boolean; latencyMs: number; a4: number;
};
export type TakePosition = {
  elapsed: number;
  remaining: number;
  beat: number;
  count: number;
  played: number;
  current: number;
};

export function durationMs(piece: PerformancePiece) {
  return piece.plan.totalTicks * tickSeconds(piece.bpm) * 1000;
}

// Onset detection and pitch need different windows. Wait for the attack
// transient to settle, then use the median before the *next* attack.
export function collectNotes(start: number, duration: number, latencyMs: number, leadMs = 150) {
  const notes: PlayedNote[] = [];
  let last: PlayedNote | undefined;
  let recent: number[] = [];
  function frame({ time, onset, hz, confidence }: MicFrame) {
    if (onset !== undefined) {
      const ms = (onset - start) * 1000;
      const adjusted = ms - latencyMs;
      last = undefined;
      if (adjusted >= -leadMs && adjusted <= duration + 150) {
        last = { ms };
        notes.push(last);
        recent = [];
      }
    }
    if (!last || !hz || (confidence ?? 0) < 0.7) return;
    const age = (time - start) * 1000 - last.ms;
    if (age < 70 || age > 165) return;
    recent.push(hz);
    recent.sort((a, b) => a - b);
    last.hz = recent[Math.floor(recent.length / 2)];
  }
  return { frame, notes };
}

/** One fixed-speed attempt. Input, count-in, visual prompts and score use the
 * same AudioContext timebase. No guitar or vocal source is scheduled here. */
export function beginTake(context: AudioContext, piece: PerformancePiece,
  targets: ScoreTarget[], options: TakeOptions) {
  const { countIn, latencyMs, click } = options;
  const pulse = countInPlan({ meter: piece.music.meter, bpm: piece.bpm }, 1);
  const intro = countIn * pulse.beats.length;
  const origin = context.currentTime + (intro ? 0.15 : 0.4);
  const start = origin + intro * pulse.interval;
  const duration = durationMs(piece);
  const end = start + duration / 1000;
  // At high 6/8 speeds the final preparatory click can fall inside 150 ms.
  const input = collectNotes(start, duration, latencyMs, intro ? Math.min(150, pulse.interval * 500) : 150);
  const sources = new Set<OscillatorNode>();
  let nextBeat = 0, current = 0;
  let closed = false;

  function frame(sample: MicFrame) {
    if (closed) return;
    const now = sample.time;
    input.frame(sample);
    if (click) {
      while (origin + nextBeat * pulse.interval < Math.min(end - 1e-6, now + 0.15)) {
        const at = origin + nextBeat * pulse.interval;
        const beat = pulse.beats[nextBeat++ % pulse.beats.length];
        if (at < now - 0.025) continue;
        const node = scheduleCountInClick(context, Math.max(at, now), beat.accent);
        sources.add(node);
        node.addEventListener("ended", () => sources.delete(node), { once: true });
      }
    }
    const beatIndex = Math.max(0, Math.floor((now - origin) / pulse.interval));
    const elapsed = (now - start) * 1000;
    while (current + 1 < targets.length && elapsed >= targets[current + 1].ms) current++;
    const position: TakePosition = {
      elapsed, remaining: Math.max(0, intro - beatIndex),
      beat: 1 + beatIndex % pulse.beats.length, count: pulse.beats.length,
      played: input.notes.length, current,
    };
    // Keep the microphone open briefly for late attacks and their pitch.
    if (elapsed < duration + Math.max(0, latencyMs) + 340) return { position };
    stop();
    return { position, result: scorePerformance(targets, input.notes, options) };
  }
  function stop() {
    closed = true;
    for (const node of sources) {
      try { node.stop(); } catch { /* Audio context already closed. */ }
    }
    sources.clear();
  }
  return { frame, stop };
}
