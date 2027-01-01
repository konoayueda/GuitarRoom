import {
  arrangementSchema, listBars, type Arrangement, type ArrangementEvent,
} from "./arrangement";
import { CHORDS, type Chord } from "./chords";
import { patternMusic, type RhythmPattern } from "./rhythm-pattern";

type Options = {
  bars: string[][];
  pattern: RhythmPattern;
  label: string;
  repeat: number;
  shapes?: ReadonlyMap<string, Chord>;
};

export function chordToken(text: string) {
  return text.trim().replaceAll("♯", "#").replaceAll("♭", "b")
    .replace(/^[a-g]/, root => root.toUpperCase());
}

// With no explicit barlines a space starts the next bar. Between barlines
// the same separator divides the available time among several chords.
export function parseProgression(text: string): string[][] {
  const bars: string[][] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replaceAll("｜", "|").trim();
    if (!line) continue;
    const split = (s: string) => s.split(/[\s,，、]+/).filter(Boolean).map(chordToken);
    const groups = line.includes("|")
      ? line.replace(/^\|/, "").replace(/\|$/, "").split("|").map(split)
      : split(line).map(token => [token]);
    if (!groups.length) throw new Error("请填写和弦名称。");
    for (const group of groups) {
      if (!group.length) throw new Error("第 " + (bars.length + 1) + " 小节为空，请补入和弦。");
      if (group.some(name => name === "?" || name === "？"))
        throw new Error("第 " + (bars.length + 1) + " 小节缺少和弦，请将问号改为和弦名称。");
      if (group.length > 18)
        throw new Error("节奏型每小节最多 18 格，请在和弦之间补入小节线。");
      if (group.some(name => name.length > 40)) throw new Error("和弦名称最多 40 个字符，请用空格隔开和弦。");
      bars.push(group);
      if (bars.length > 32) throw new Error("一段最多 32 小节，请分段加入。");
    }
  }
  if (!bars.length) throw new Error("请先输入和弦进行。");
  return bars;
}

function arrangeBar(names: string[], pattern: RhythmPattern, bpm: number, shapes?: Options["shapes"]) {
  const { steps, stepTicks } = pattern;
  const slot = steps.length / names.length;
  if (!names.length || !steps.length || !Number.isInteger(slot))
    throw new Error(steps.length + " 格无法等分给 " + names.length + " 个和弦，请换节奏型或调整和弦数量。");
  const events: ArrangementEvent[] = [];
  for (let start = 0; start < steps.length;) {
    const name = names[start / slot];
    const chord = shapes?.get(name) ?? CHORDS.find(c => c.name === name);
    if (!chord || chordToken(chord.name) !== name || !chord.frets.some(f => f >= 0))
      throw new Error("请为「" + name + "」指定可弹的按法，或检查和弦名称。");
    let end = start + slot;
    while (end < steps.length && names[end / slot] === name) end += slot;
    // Keep the grid phase when a chord changes. Mask the other chords'
    // strokes so a string is checked only against its own fingering.
    const first = steps.slice(start, end).find(step => step.action !== "skip");
    if (!first) throw new Error("「" + name + "」只遇到空挥，请换节奏型或减少和弦。");
    if (first.action === "hold") throw new Error("「" + name + "」从延续开始，无法延续上个和弦，请调整换和弦位置或节奏型。");
    const part: RhythmPattern = {
      ...pattern, steps: steps.map((step, i) => i >= start && i < end ? step : { action: "skip" }),
    };
    const rendered = patternMusic(part, chord, bpm);
    if (rendered.errors.length) throw new Error(rendered.errors[0]);
    const cells = rendered.music.sections[0].bars[0].events;
    for (let i = start; i < end; i++) {
      const cell = cells[i];
      const step = steps[i];
      // Training schedules percussion and accents separately. Persist them
      // on the score itself so playback and editing need no training state.
      if (step.action === "mute") {
        cell.notes = [{
          offsetTick: 0, stringIndex: 2, fret: 0, durationTicks: stepTicks, technique: "mute",
        }];
      }
      // A fretted note may ring over skipped cells but stops at the next change.
      for (const note of cell.notes ?? []) {
        if (step.accent) note.accent = true;
        if (note.sustainTicks !== undefined)
          note.sustainTicks = Math.min(note.sustainTicks, (end - i) * stepTicks);
      }
      events.push({ ...cell, id: crypto.randomUUID() });
    }
    start = end;
  }
  return events;
}

export function appendAccompaniment(current: Arrangement, options: Options): Arrangement {
  const { bars, pattern, repeat, shapes } = options;
  const label = options.label.trim();
  if (!label || label.length > 30) throw new Error("段落名称须为 1 至 30 个字符。");
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 8) throw new Error("段落遍数应为 1 到 8。");
  if (current.sections.length && current.meter !== pattern.meter)
    throw new Error("请选用与原编排一致的 " + current.meter + " 节奏型。");
  if (!bars.length || bars.length > 32) throw new Error("每段请填写 1 至 32 小节。");
  if (current.sections.length >= 16 || listBars(current).length + bars.length > 128)
    throw new Error("一份编排最多 16 个段落、128 个小节，请缩短或整理后再试。");
  const section = {
    id: crypto.randomUUID(), label, repeat,
    bars: bars.map((names, i) => {
      try {
        return { id: crypto.randomUUID(), events: arrangeBar(names, pattern, current.bpm, shapes) };
      } catch (error) {
        throw new Error("第 " + (i + 1) + " 小节，" + (error instanceof Error ? error.message : "无法生成伴奏。"));
      }
    }),
  };
  const next: Arrangement = {
    ...current,
    meter: pattern.meter,
    pattern: current.sections.length ? current.pattern :
      pattern.steps.some(step => step.action === "down" || step.action === "up") ? "strum" : "arpeggio",
    sections: [...current.sections, section],
  };
  if (!arrangementSchema.safeParse(next).success)
    throw new Error("请先补齐写谱中的小节时值并核对弦位，再追加伴奏。");
  return next;
}
