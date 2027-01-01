import { scheduleGuitarString, type GuitarTone } from "./guitar-sound";

let context: AudioContext | null = null;
export function audioContext() {
  if (!context) context = new AudioContext();
  return context;
}
export function pluck(
  midi: number,
  when?: number,
  volume = 0.35,
  endAt?: number,
) {
  const ctx = audioContext();
  return scheduleGuitarString(ctx, midi, when ?? ctx.currentTime, volume, endAt);
}

/** Compare the same short C arpeggio across timbres. Cancelling also works
 * while the browser is still granting audio playback to this tab. */
export function previewGuitarTone(tone: GuitarTone, onEnd?: () => void) {
  let cancelled = false;
  const sources: AudioBufferSourceNode[] = [];
  function stop() {
    if (cancelled) return;
    cancelled = true;
    for (const source of sources) source.stop();
  }
  async function begin() {
    const ctx = audioContext();
    await ctx.resume();
    if (cancelled) return;
    const start = ctx.currentTime + 0.045;
    for (const midi of [48, 52, 55, 60, 64]) {
      const at = start + sources.length * 0.21;
      sources.push(scheduleGuitarString(ctx, midi, at, 0.29, at + 1.18, tone));
    }
    sources.at(-1)!.addEventListener("ended", () => {
      if (!cancelled) onEnd?.();
    }, { once: true });
  }
  void begin().catch(() => {
    if (cancelled) return;
    stop();
    onEnd?.();
  });
  return stop;
}

export async function playChord(frets: number[], capo = 0, spread = 0.04) {
  const ctx = audioContext();
  await ctx.resume();
  const tuning = [40, 45, 50, 55, 59, 64];
  let count = 0;
  return frets.flatMap((f, i) =>
    f < 0
      ? []
      : [
          pluck(
            tuning[i] + f + capo,
            ctx.currentTime + 0.02 + count++ * spread,
          ),
        ],
  );
}

/** A sustained reference tone for the written vocal melody. */
export function melodyTone(
  midi: number,
  when: number,
  endAt: number,
  volume = 0.18,
) {
  const ctx = audioContext(),
    source = ctx.createOscillator(),
    gain = ctx.createGain();
  source.type = "triangle";
  source.frequency.value = 440 * 2 ** ((midi - 69) / 12);
  const duration = Math.max(0.001, endAt - when),
    attackEnd = when + Math.min(0.02, duration / 3),
    releaseStart = Math.max(attackEnd, endAt - Math.min(0.035, duration / 3));
  gain.gain.setValueAtTime(0, when);
  gain.gain.linearRampToValueAtTime(volume, attackEnd);
  gain.gain.setValueAtTime(volume, releaseStart);
  gain.gain.linearRampToValueAtTime(0, Math.max(when + 0.001, endAt));
  source.connect(gain);
  gain.connect(ctx.destination);
  source.start(when);
  source.stop(Math.max(when + 0.022, endAt + 0.01));
  source.onended = () => {
    source.disconnect();
    gain.disconnect();
  };
  return source;
}
