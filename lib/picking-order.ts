import {
  buildPlaybackAttacks,
  type Arrangement,
  type ArrangementAttack,
  type PlaybackPlan,
} from "./arrangement";
import { isLinkedTechnique } from "./guitar-expression";

export type PickNote = {
  string: number;
  fret: number;
  endTick: number;
  technique?: Exclude<ArrangementAttack["technique"], "mute">;
  accent?: boolean;
};
export type PickGroup = {
  tick: number;
  stroke: "pluck" | "up" | "down";
  notes: PickNote[];
  muted?: boolean;
  accent?: boolean;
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
  let firstDelay: number | undefined;
  for (const attack of buildPlaybackAttacks(plan, arrangement, capo)) {
    const { startTick: tick, stringIndex, fret, gateTicks, delaySeconds, technique, accent } = attack;
    if (technique === "mute") {
      // A percussion stroke has no fret, sustain or left-hand deadline.
      groups.push({ tick, stroke: "pluck", notes: [], muted: true, accent });
      continue;
    }
    const note: PickNote = {
      string: 6 - stringIndex, fret, endTick: tick + gateTicks,
      ...(technique ? { technique } : {}), ...(accent ? { accent } : {}),
    };
    byString[stringIndex].push({ tick, note });

    let group = groups.at(-1);
    if (!group || group.tick !== tick) {
      group = { tick, stroke: "pluck", notes: [] };
      groups.push(group);
      firstDelay = undefined;
    }
    if (!isLinkedTechnique(technique)) {
      // Only picked strings determine direction. Legato targets can start
      // alongside a sweep but have no right-hand delay of their own.
      firstDelay ??= delaySeconds;
      if (delaySeconds !== firstDelay) group.stroke = delaySeconds < firstDelay ? "up" : "down";
    }
    if (accent) group.accent = true;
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
  includePercussion = false,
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
  return { groups: includePercussion ? groups : groups.filter(group => !group.muted), sustained };
}
