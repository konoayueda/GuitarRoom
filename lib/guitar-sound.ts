import type { Arrangement, ArrangementAttack } from "./arrangement";
import { isLinkedTechnique } from "./guitar-expression";
import { midiHz } from "./pitch";

export type GuitarTone = NonNullable<Arrangement["tone"]>;
type Articulation = Pick<ArrangementAttack, "technique"> & { fromMidi?: number };

// Excite the delay line with a pitched string and a short pick transient.
// Nylon has less upper partial energy; a clean pickup sustains its harmonics.
const voices = {
  steel: { harmonics: [0.19, 0.10, 0.07, 0.03, 0.05, 0.03], noise: 0.33, decay: 0.55 },
  nylon: { harmonics: [0.26, 0.085, 0.025, 0.01], noise: 0.055, decay: 0.38 },
  clean: { harmonics: [0.19, 0.04, 0.13, 0.02, 0.065], noise: 0.015, decay: 0.95 },
};

const samples = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

function stringBuffer(
  ctx: BaseAudioContext, period: number, hz: number, tone: GuitarTone,
  attack: "pluck" | "legato" | "harmonic", seconds: number,
) {
  // Reuse the common short samples across chords and loops. Long tied notes
  // can span many bars, but even the clean string decays below -70 dB by 8 s.
  const duration = Math.max(2, Math.min(8, seconds));
  const key = tone + ":" + hz + ":" + attack;
  const cache = samples.get(ctx) ?? new Map<string, AudioBuffer>();
  const cached = duration === 2 && cache.get(key);
  if (cached) return cached;
  const { harmonics, noise, decay } = voices[tone];
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Natural harmonics already arrive at their sounding pitch. Leave the
  // fundamental clear, with just a hint of the instrument's upper partials.
  const harmonic = attack === "harmonic";
  const upper = harmonic ? 0.15 : attack === "legato" ? 0.5 : 1;
  let mean = 0;
  for (let i = 0; i < period; i++) {
    const angle = (2 * Math.PI * i) / period;
    let value = attack === "pluck" ? (Math.random() * 2 - 1) * noise : 0;
    for (let h = 1; h <= harmonics.length && h * 2 < period; h++) {
      const weight = h === 1 ? (harmonic ? 0.22 : harmonics[0]) : harmonics[h - 1] * upper;
      value += weight * Math.sin(h * angle);
    }
    data[i] = value;
    mean += value;
  }
  for (let i = 0; i < period; i++) data[i] -= mean / period;
  if (harmonic) {
    // Skip the averaging filter here so high harmonics ring out as well.
    const feedback = Math.exp(-1 / (hz * (0.7 + 0.3 * decay)));
    for (let i = period; i < data.length; i++) data[i] = feedback * data[i - period];
  } else {
    const feedback = 0.5 * Math.exp(-1 / (hz * decay));
    for (let i = period; i < data.length; i++) {
      data[i] = feedback * (data[i - period] + data[i - period + 1]);
    }
  }
  if (duration === 2) {
    if (cache.size >= 24) cache.delete(cache.keys().next().value!);
    cache.set(key, buffer);
    samples.set(ctx, cache);
  }
  return buffer;
}

/** Schedule one pitched attack. A slide starts on the preceding fret and
 * reaches the destination inside this note, even in a very short loop. */
export function scheduleGuitarString(
  ctx: BaseAudioContext, midi: number, start: number, volume: number,
  endAt?: number, tone: GuitarTone = "steel", note?: Articulation,
) {
  const technique = note?.technique;
  const palm = technique === "palm";
  const harmonic = technique === "harmonic";
  const legato = isLinkedTechnique(technique);
  const end = Math.min(endAt ?? start + 2, start + (palm ? 0.14 : 8));
  const duration = end - start;
  const hz = midiHz(midi);
  const period = Math.max(2, Math.round(ctx.sampleRate / hz));
  // Averaging adjacent samples in the feedback path shortens the period by half a sample.
  const rate = hz * (harmonic ? period : period - 0.5) / ctx.sampleRate;
  const glide = technique === "slide" && note?.fromMidi !== undefined
    ? midiHz(note.fromMidi) / hz : 1;
  const glideTime = Math.min(0.12, duration * 0.45);
  const source = ctx.createBufferSource();
  source.buffer = stringBuffer(ctx, period, hz, tone, harmonic ? "harmonic" : legato ? "legato" : "pluck",
    (duration + glideTime * Math.max(0, glide - 1)) * rate + 0.01);
  source.playbackRate.value = rate;
  if (glide !== 1) {
    source.playbackRate.setValueAtTime(rate * glide, start);
    source.playbackRate.exponentialRampToValueAtTime(rate, start + glideTime);
  }
  const peak = volume * (technique === "pull" ? 0.68 : legato ? 0.8 : 1);
  const gain = ctx.createGain();
  const attack = Math.min(duration / 4, legato ? 0.007 : harmonic ? 0.004 : 0.001);
  gain.gain.value = peak;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(peak, start + attack);
  if (palm) {
    gain.gain.exponentialRampToValueAtTime(peak * 0.025, start + duration * 0.85);
  } else {
    gain.gain.setValueAtTime(peak, Math.max(start + attack, end - 0.025));
  }
  gain.gain.linearRampToValueAtTime(0, end);
  source.connect(gain);
  gain.connect(ctx.destination);
  source.start(start);
  source.stop(end + 0.01);
  source.onended = () => {
    source.disconnect();
    gain.disconnect();
  };
  return source;
}
