import {
  buildPlaybackAttacks,
  type Arrangement,
  type PlaybackPlan,
} from "./arrangement";

export type PickNote = { string: number; fret: number; endTick: number };
export type PickGroup = {
  tick: number;
  stroke: "pluck" | "up" | "down";
  notes: PickNote[];
};
export type PickingOrder = {
  groups: PickGroup[];
  byString: { tick: number; note: PickNote }[][];
};

/** Use the same merged attacks as the player. Ticks stay in plan coordinates
 * at every playback rate, and frets stay relative to the capo. */
export function buildPickingOrder(
  plan: PlaybackPlan,
  arrangement: Arrangement,
  capo: number,
): PickingOrder {
  const groups: PickGroup[] = [];
  const byString: PickingOrder["byString"] = Array.from({ length: 6 }, () => []);
  let firstDelay = 0;
  for (const attack of buildPlaybackAttacks(plan, arrangement, capo)) {
    const { startTick: tick, stringIndex, fret, gateTicks, delaySeconds } = attack;
    const note = { string: 6 - stringIndex, fret, endTick: tick + gateTicks };
    byString[stringIndex].push({ tick, note });

    let group = groups.at(-1);
    if (!group || group.tick !== tick) {
      group = { tick, stroke: "pluck", notes: [] };
      groups.push(group);
      firstDelay = delaySeconds;
    } else if (delaySeconds !== firstDelay) {
      // Attacks arrive from string 6 to 1. A decreasing delay means an
      // upstroke. The tiny strum offsets never become separate left-hand cues.
      group.stroke = delaySeconds < firstDelay ? "up" : "down";
    }
    if (group.stroke === "up") group.notes.unshift(note);
    else group.notes.push(note);
  }
  return { groups, byString };
}

function firstAtOrAfter(entries: { tick: number }[], tick: number) {
  let lo = 0, hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (entries[mid].tick < tick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Last sounding fret on each string within the outgoing chord, if played.
 * A manual note can change which contacts are still in place. */
export function lastPicks(order: PickingOrder, startTick: number, endTick: number) {
  return order.byString.map(entries => {
    const last = entries[firstAtOrAfter(entries, endTick) - 1];
    return last && (last.tick >= startTick || last.note.endTick > startTick) ? last.note : undefined;
  });
}

/** New attacks in [startTick, endTick) plus notes still ringing at its start. */
export function picksFor(
  order: PickingOrder,
  startTick: number,
  endTick: number,
): { groups: PickGroup[]; sustained: PickNote[] } {
  if (!(startTick < endTick)) return { groups: [], sustained: [] };
  const groups = order.groups.slice(
    firstAtOrAfter(order.groups, startTick),
    firstAtOrAfter(order.groups, endTick),
  );
  const sustained: PickNote[] = [];
  // The next attack on a string cuts the previous gate, so at most one
  // preceding note per string can still be sounding, even across long ties.
  for (const entries of order.byString) {
    const previous = entries[firstAtOrAfter(entries, startTick) - 1];
    if (previous && previous.note.endTick > startTick) sustained.push(previous.note);
  }
  return { groups, sustained };
}
