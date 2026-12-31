import { tickSeconds } from "./arrangement";

export type TrainingTempo = {
  startBpm: number;
  targetBpm: number;
  stepBpm: number;
  everyLoops: number;
};

export type TrainingStats = {
  bpm: number;
  completedLoops: number;
  elapsedMs: number;
  /** Speed of the last fully played loop, which can differ from the current one. */
  completedBpm?: number;
};

export type TrainingRhythm = {
  click: boolean;
  backing: boolean;
  /** Attack and mute positions in ticks relative to each loop. */
  accents: number[];
  muted: number[];
};

export type TrainingRun = {
  tempo?: TrainingTempo;
  rhythm?: TrainingRhythm;
  onFinish: (stats: TrainingStats) => void;
};

export function isTrainingTempo(value: unknown): value is TrainingTempo {
  if (!value || typeof value !== "object") return false;
  const { startBpm, targetBpm, stepBpm, everyLoops } = value as TrainingTempo;
  return Number.isFinite(startBpm) && Number.isFinite(targetBpm) &&
    startBpm >= 15 && targetBpm >= startBpm && targetBpm <= 240 &&
    Number.isInteger(stepBpm) && stepBpm >= 1 && stepBpm <= 20 &&
    Number.isInteger(everyLoops) && everyLoops >= 1 && everyLoops <= 20;
}

/** One clock for both look-ahead scheduling and the visible playhead. Only
 * tempo changes need entries. The last stage continues indefinitely. */
export function createTrainingClock(totalTicks: number, fixedBpm: number, tempo?: TrainingTempo) {
  if (!Number.isSafeInteger(totalTicks) || totalTicks <= 0 ||
      !Number.isFinite(fixedBpm) || fixedBpm <= 0 ||
      (tempo !== undefined && !isTrainingTempo(tempo))) {
    throw new RangeError("请检查训练速度和循环范围。");
  }
  const { startBpm, targetBpm, stepBpm, everyLoops } = tempo ?? {
    startBpm: fixedBpm, targetBpm: fixedBpm, stepBpm: 1, everyLoops: 1,
  };
  const stages: { bpm: number; at: number; seconds: number }[] = [];
  let at = 0;
  for (let bpm = startBpm; ; bpm = Math.min(targetBpm, bpm + stepBpm)) {
    const seconds = tickSeconds(bpm);
    stages.push({ bpm, at, seconds });
    if (bpm === targetBpm) break;
    at += everyLoops * totalTicks * seconds;
  }

  function cycle(pass: number) {
    const i = Math.min(Math.floor(pass / everyLoops), stages.length - 1);
    const { at, seconds, bpm } = stages[i];
    return { start: at + (pass - i * everyLoops) * totalTicks * seconds, seconds, bpm };
  }

  function position(elapsed: number) {
    // AudioContext timestamps are seconds. Allow a nanosecond for cancellation
    // error when subtracting a large origin right on a loop boundary.
    const time = Math.max(0, elapsed) + 1e-9;
    let lo = 0, hi = stages.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (stages[mid].at <= time) lo = mid;
      else hi = mid;
    }
    const { bpm, at, seconds } = stages[lo];
    const ticks = Math.floor((time - at) / seconds);
    return {
      bpm,
      completedLoops: lo * everyLoops + Math.floor(ticks / totalTicks),
      tick: ticks % totalTicks,
    };
  }

  function stats(elapsed: number, point = position(elapsed)): TrainingStats {
    const { bpm, completedLoops } = point;
    return {
      bpm, completedLoops,
      elapsedMs: Math.floor(Math.max(0, elapsed) * 1000 + 1e-6),
      ...(completedLoops ? { completedBpm: cycle(completedLoops - 1).bpm } : {}),
    };
  }
  return { startBpm, cycle, position, stats };
}
