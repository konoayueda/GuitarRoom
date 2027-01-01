import { barTicks, type Arrangement, type PlaybackPlan } from "./arrangement";
import { techniqueNames } from "./guitar-expression";
import { picksFor, type PickingOrder } from "./picking-order";
import { rhythmGrids, type RhythmPattern, type RhythmStep } from "./rhythm-pattern";

/** Copy the right-hand attacks of one played bar, independent of the original
 * pitches. Never quantize an attack or invent a pick for an incoming tie. */
export function extractRhythm(
  order: PickingOrder,
  bar: PlaybackPlan["bars"][number],
  meter: Arrangement["meter"],
): { pattern?: RhythmPattern; reason?: string } {
  const { startTick, endTick } = bar;
  if (startTick < 0 || endTick - startTick !== barTicks(meter)) {
    return { reason: "专项裁切了这个小节，请回到完整小节再提取。" };
  }
  const { groups, sustained } = picksFor(order, startTick, endTick, true);
  if (!groups.length) {
    return { reason: sustained.length
      ? "本小节只有上小节的延音，没有新拨弦。"
      : "本小节没有扫弦或拨弦，请换一个小节。" };
  }
  for (const group of groups) {
    const technique = group.notes.find(note => note.technique)?.technique;
    if (technique) {
      return { reason: "节奏型无法保留" + techniqueNames[technique] + "，请在跟练中练习这个小节。" };
    }
    if (group.accent && group.notes.some(note => !note.accent)) {
      return { reason: "本小节同拍只有部分弦带重音，节奏型只能整格设置重音。" };
    }
  }
  if (groups.some(g => g.stroke === "pluck" && g.notes.length > 4)) {
    return { reason: "本小节有超过 4 根弦的同拨，节奏型每格最多同拨 4 根弦。" };
  }
  const stepTicks = rhythmGrids(meter)
    .map(grid => Number(grid.value))
    .find(step => groups.every(g => (g.tick - startTick) % step === 0));
  if (!stepTicks) {
    return { reason: "本小节起音过密或混用了不同细分，现有节奏网格无法准确表示。" };
  }

  const steps: RhythmStep[] = [];
  let index = 0, ringingUntil = startTick;
  for (let tick = startTick; tick < endTick; tick += stepTicks) {
    const pick = groups[index];
    if (pick?.tick !== tick) {
      // A standalone pattern can hold only sounds it started itself.
      steps.push({ action: tick < ringingUntil ? "hold" : "skip" });
      continue;
    }
    index++;
    const accent = pick.accent ? { accent: true } : {};
    if (pick.muted) {
      steps.push({ action: "mute", ...accent });
      ringingUntil = tick;
      continue;
    }
    steps.push({ action: pick.stroke, strings: pick.notes.map(n => n.string), ...accent });
    for (const note of pick.notes) ringingUntil = Math.max(ringingUntil, note.endTick);
  }
  return {
    pattern: {
      id: "score:" + bar.bar.id, name: "第 " + bar.number + " 小节", meter, stepTicks, steps,
    },
  };
}
