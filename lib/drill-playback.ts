import {
  barTicks,
  type Arrangement,
  type PlaybackPlan,
} from "./arrangement";

/**
 * Take a half-open interval on event boundaries, in *played* order. A pair at
 * the loop seam may continue into the next pass. Never rebuild from written
 * bar numbers, which lose section repeats and mid-bar changes.
 */
export function buildDrillPlayback(
  arrangement: Arrangement,
  plan: PlaybackPlan,
  { startTick, endTick }: { startTick: number; endTick: number },
): PlaybackPlan {
  const empty: PlaybackPlan = { bars: [], events: [], totalTicks: 0 };
  if (
    !Number.isInteger(startTick) || !Number.isInteger(endTick) ||
    startTick < 0 || startTick >= plan.totalTicks ||
    endTick <= startTick || endTick > 2 * plan.totalTicks
  ) return empty;

  const totalTicks = endTick - startTick;
  const barLength = barTicks(arrangement.meter);
  const bars: PlaybackPlan["bars"] = [];
  const events: PlaybackPlan["events"] = [];
  let cursor = 0;
  for (const shift of [-startTick, plan.totalTicks - startTick]) {
    if (shift >= totalTicks) break;
    for (const entry of plan.events) {
      const start = entry.startTick + shift;
      const end = entry.endTick + shift;
      if (end <= 0) continue;
      if (start >= totalTicks) break;
      if (start !== cursor || end > totalTicks) return empty;

      // The visual cursor uses ticks relative to the original bar. Its first
      // downbeat can precede zero. The bar end also caps guitar sustain.
      const barStart = entry.bar.startTick + shift;
      let bar = bars.at(-1);
      if (!bar || bar.startTick !== barStart) {
        const barEnd = Math.min(totalTicks, barStart + barLength);
        bar = {
          ...entry.bar,
          occurrenceIndex: bars.length,
          startTick: barStart,
          endTick: barEnd,
        };
        // The vocal scheduler reads entire bars. Crop before it merges ties
        // so a note outside the drill cannot absorb its first attack.
        if (bar.bar.vocalNotes && (barStart < 0 || barEnd < barStart + barLength)) {
          bar.bar = {
            ...bar.bar,
            vocalNotes: bar.bar.vocalNotes
              .filter((n) => barStart + n.tick >= 0 && barStart + n.tick < barEnd)
              .map((n) => ({
                ...n,
                durationTicks: Math.min(n.durationTicks, barEnd - barStart - n.tick),
              })),
          };
        }
        bars.push(bar);
      }
      events.push({ event: entry.event, bar, startTick: start, endTick: end });
      cursor = end;
    }
  }
  return cursor === totalTicks ? { bars, events, totalTicks } : empty;
}
