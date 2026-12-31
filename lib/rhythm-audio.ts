import { barTicks, type Arrangement } from "./arrangement";
import { countInPlan, type CountInBeat } from "./count-in";
import type { TrainingRhythm } from "./training-tempo";

type Percussion =
  | { sound: "click"; startTick: number; accent: CountInBeat["accent"] }
  | { sound: "muted"; startTick: number };

/** Leave the cues in score ticks so a tempo step retimes the whole band. */
export function rhythmPercussion(
  arrangement: Arrangement,
  totalTicks: number,
  rhythm: TrainingRhythm,
) {
  const cues: Percussion[] = [];
  if (rhythm.click) {
    const { beats } = countInPlan(arrangement, 1);
    const step = barTicks(arrangement.meter) / beats.length;
    for (let tick = 0, i = 0; tick < totalTicks; tick += step, i++) {
      cues.push({ sound: "click", startTick: tick, accent: beats[i % beats.length].accent });
    }
  }
  if (rhythm.backing) {
    for (const tick of new Set(rhythm.muted)) {
      if (Number.isInteger(tick) && tick >= 0 && tick < totalTicks) {
        cues.push({ sound: "muted", startTick: tick });
      }
    }
  }
  return cues;
}

/** A damped brush of noise with no pitched string or resonating tail. */
export function scheduleMutedStrum(
  ctx: AudioContext,
  at: number,
  until: number,
  accented: boolean,
) {
  const duration = Math.min(0.055, until - at);
  const length = Math.ceil(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  const amplitude = accented ? 0.48 : 0.32;
  let noise = 0;
  for (let i = 0; i < length; i++) {
    const t = i / length;
    noise = 0.6 * noise + 0.4 * (Math.random() * 2 - 1);
    samples[i] = amplitude * noise * Math.min(1, t * 60) * (1 - t) ** 3;
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.onended = () => source.disconnect();
  source.start(at);
  source.stop(at + duration);
  return source;
}
