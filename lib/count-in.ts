import { barTicks, tickSeconds, type Arrangement } from "./arrangement";

export type CountInBars = 0 | 1 | 2;
export type CountInBeat = {
  bar: number;
  beat: number;
  beatsPerBar: number;
  remaining: number;
  accent: "strong" | "secondary" | "light";
};

// BPM always counts quarter notes in an arrangement, including in 6/8.
// The click track and visual count use the same audio clock as the score.
export function countInPlan(
  { meter, bpm }: Pick<Arrangement, "meter" | "bpm">,
  bars: CountInBars,
) {
  const beatTicks = meter === "6/8" ? 12 : 24;
  const beatsPerBar = barTicks(meter) / beatTicks;
  const total = bars * beatsPerBar;
  const interval = tickSeconds(bpm) * beatTicks;
  const beats = Array.from({ length: total }, (_, index): CountInBeat => {
    const beat = (index % beatsPerBar) + 1;
    return {
      bar: Math.floor(index / beatsPerBar) + 1,
      beat,
      beatsPerBar,
      remaining: total - index,
      accent: beat === 1 ? "strong" :
        meter === "6/8" && beat === 4 ? "secondary" : "light",
    };
  });
  return { beats, interval, duration: total * interval };
}

export function scheduleCountInClick(
  context: AudioContext,
  at: number,
  accent: CountInBeat["accent"],
) {
  const source = context.createOscillator();
  const gain = context.createGain();
  const strong = accent === "strong";
  const secondary = accent === "secondary";
  source.frequency.value = strong ? 1200 : secondary ? 980 : 760;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(strong ? 0.21 : secondary ? 0.17 : 0.13, at + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  source.connect(gain);
  gain.connect(context.destination);
  source.onended = () => {
    source.disconnect();
    gain.disconnect();
  };
  source.start(at);
  source.stop(at + 0.055);
  return source;
}
