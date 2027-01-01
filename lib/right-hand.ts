import { barTicks, type Arrangement, type PlaybackPlan } from "./arrangement";
import { landingOffset } from "./landing-priority";
import { picksFor, type PickGroup, type PickingOrder } from "./picking-order";

export type RightHandMode = "standard" | "alternate";
export type RightHandCue = {
  symbol: string;
  label: string;
  detail: string;
  strings: string;
  kind: "up" | "down" | "single" | "together";
};
export type RightHandSlot = {
  tick: number;
  offset: number;
  beat: string;
  strong: boolean;
  kind: "attack" | "hold" | "rest";
  cue?: RightHandCue;
  /** Strings still sounding from an earlier attack, excluding any re-picked now. */
  ringing: number[];
};

const fingerNames = { P: "拇指", I: "食指", M: "中指", A: "无名指" };
const byString = ["A", "M", "I", "P", "P", "P"] as const;
function singleTreble(group: PickGroup) {
  return group.stroke === "pluck" && group.notes.length === 1 && group.notes[0].string <= 3;
}

export function rightHandCue(
  group: PickGroup,
  mode: RightHandMode = "standard",
  alternateIndex = 0,
): RightHandCue {
  const { stroke, notes } = group;
  const numbers = notes.map(n => n.string);
  if (stroke === "up" || stroke === "down") {
    const up = stroke === "up";
    const strings = numbers.join(" → ");
    const label = up ? "上扫" : "下扫";
    return {
      kind: stroke, strings, label, symbol: up ? "↑" : "↓",
      detail: "按 " + strings + " 的弦序" + label + "，一次扫过。",
    };
  }
  const strings = numbers.join(" + ");
  const alternate = mode === "alternate" && singleTreble(group);
  if (numbers.length === 1) {
    const symbol = alternate ? (alternateIndex % 2 ? "M" : "I") : byString[numbers[0] - 1];
    const label = fingerNames[symbol];
    return {
      kind: "single", strings, label, symbol,
      detail: (alternate ? "食指、中指交替，这次用" : "用") + label + "拨 " + strings + " 弦。",
    };
  }
  const fingers = numbers.map(n => byString[n - 1]);
  if (new Set(fingers).size !== fingers.length) {
    return {
      kind: "together", strings, label: "同拨", symbol: "同拨",
      detail: "同时拨响 " + strings + " 弦。多根低音弦共用拇指，请自行分配指法。",
    };
  }
  const actions = fingers.map((f, i) => fingerNames[f] + "拨 " + numbers[i] + " 弦");
  return {
    kind: "together", strings, label: "同拨", symbol: fingers.join("+"),
    detail: actions.join("、") + "，同时拨响。",
  };
}

// Index the alternating strokes once per playback plan. A seek into the middle
// of a run has the same fingering as playing through the preceding bars.
const middleFingers = new WeakMap<PickingOrder, WeakSet<PickGroup>>();
function alternatePicks(order: PickingOrder) {
  const cached = middleFingers.get(order);
  if (cached) return cached;
  const middle = new WeakSet<PickGroup>();
  let end = -1, useMiddle = false;
  for (const group of order.groups) {
    if (!singleTreble(group)) {
      end = -1;
      continue;
    }
    if (end < group.tick) useMiddle = false;
    if (useMiddle) middle.add(group);
    useMiddle = !useMiddle;
    end = Math.max(end, group.notes[0].endTick);
  }
  middleFingers.set(order, middle);
  return middle;
}

export function beatName(offset: number, unit: number, meter: Arrangement["meter"]) {
  const beat = String(Math.floor(offset / unit) + 1);
  const part = offset % unit;
  if (!part) return beat;
  if (part === unit / 2) return beat + " &";
  if (part === unit / 4) return beat + " e";
  if (part === unit * 3 / 4) return beat + " a";
  return beat + " + " + landingOffset(part, meter).replace(" 拍", "");
}

export function rightHandBar(
  order: PickingOrder,
  bar: PlaybackPlan["bars"][number],
  meter: Arrangement["meter"],
  mode: RightHandMode = "standard",
): RightHandSlot[] {
  const start = Math.max(0, bar.startTick);
  const end = Math.min(bar.endTick, bar.startTick + barTicks(meter));
  if (start >= end) return [];
  const unit = meter === "6/8" ? 12 : 24;
  const ticks = new Set([start]);
  function add(tick: number) {
    // Audio gates like 21.6 ticks affect sustain, not the written beat grid.
    if (Number.isInteger(tick) && tick >= start && tick < end) ticks.add(tick);
  }
  for (let tick = bar.startTick; tick < end; tick += unit) add(tick);
  let boundary = bar.startTick;
  for (const event of bar.bar.events) {
    add(boundary);
    boundary += event.durationTicks;
  }
  const { groups, sustained } = picksFor(order, start, end);
  const middle = mode === "alternate" && alternatePicks(order);
  const attacks = new Map<number, PickGroup>();
  const active = new Map<number, number>();
  for (const n of sustained) {
    active.set(n.string, n.endTick);
    add(n.endTick);
  }
  for (const group of groups) {
    attacks.set(group.tick, group);
    add(group.tick);
    for (const n of group.notes) add(n.endTick);
  }
  return [...ticks].sort((a, b) => a - b).map(tick => {
    const offset = tick - bar.startTick;
    const group = attacks.get(tick);
    for (const [string, until] of active) if (until <= tick) active.delete(string);
    const ringing = [...active.keys()].sort((a, b) => b - a);
    const base = {
      tick, offset, ringing, beat: beatName(offset, unit, meter),
      strong: offset === 0 || (meter === "6/8" && offset === 3 * unit),
    };
    if (!group) return { ...base, kind: ringing.length ? "hold" : "rest" };
    for (const n of group.notes) active.set(n.string, n.endTick);
    return {
      ...base, kind: "attack",
      cue: rightHandCue(group, mode, middle && middle.has(group) ? 1 : 0),
    };
  });
}
