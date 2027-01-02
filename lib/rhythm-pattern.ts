import { z } from "zod";
import {
  barTicks, durationLabel, EMPTY_ARRANGEMENT, type Arrangement, type ArrangementEvent,
} from "./arrangement";
import type { Chord } from "./chords";

type Meter = Arrangement["meter"];
const gridTicks = (meter: Meter) => meter === "6/8" ? [12, 6, 4] : [24, 12, 8, 6];

export function rhythmGrids(meter: Meter) {
  return gridTicks(meter).map(ticks => ({ value: String(ticks), label: durationLabel(ticks) }));
}

const stepSchema = z.object({
  action: z.enum(["down", "up", "mute", "skip", "hold", "bass", "pluck"]),
  strings: z.array(z.number().int().min(1).max(6)).min(1).max(6).optional(),
  accent: z.boolean().optional(),
}).strict().superRefine(({ action, strings, accent }, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (strings && new Set(strings).size !== strings.length) fail("同一格不能重复选弦。");
  if (action === "pluck" && (!strings || strings.length > 4)) fail("同拨请选择 1 至 4 根弦。");
  if (strings && !["down", "up", "pluck"].includes(action)) fail("此动作无需指定弦号。");
  if (accent && (action === "hold" || action === "skip")) fail("延续和空挥不能设置重音。");
});

const patternSchema = z.object({
  id: z.string().max(128),
  name: z.string().trim().min(1, "请填写节奏型名称。").max(40, "名称最多 40 个字符。"),
  meter: z.enum(["4/4", "3/4", "6/8"]),
  stepTicks: z.number().int().positive(),
  steps: z.array(stepSchema).min(1).max(18),
}).strict().superRefine(({ meter, stepTicks, steps }, ctx) => {
  if (!gridTicks(meter).includes(stepTicks) || steps.length * stepTicks !== barTicks(meter))
    ctx.addIssue({ code: "custom", message: "节奏格数与拍号不符，请重选网格。" });
  let ringing = false, attacks = 0;
  steps.forEach(({ action }, i) => {
    if (action === "skip") return;
    if (action === "hold") {
      if (!ringing)
        ctx.addIssue({ code: "custom", message: `第 ${i + 1} 格前没有可延续的琴音。` });
      return;
    }
    ringing = action !== "mute";
    attacks++;
  });
  if (!attacks) ctx.addIssue({ code: "custom", message: "请至少安排一次扫弦、拨弦或切音。" });
});

export type RhythmStep = z.infer<typeof stepSchema>;
export type RhythmPattern = z.infer<typeof patternSchema>;

export function blankPattern(meter: Meter, stepTicks = 12): RhythmPattern {
  if (!gridTicks(meter).includes(stepTicks)) throw new Error("这个拍号不支持所选网格。");
  return {
    id: "draft", name: "自编节奏", meter, stepTicks,
    steps: Array.from({ length: barTicks(meter) / stepTicks }, () => ({ action: "skip" })),
  };
}

// One entry per grid cell. Upper-case strokes carry an accent. The return
// stroke brushes just the treble strings, and B follows the playable bass.
export function rhythmPresets(meter: Meter): RhythmPattern[] {
  const d: RhythmStep = { action: "down" }, D = { ...d, accent: true };
  const u: RhythmStep = { action: "up", strings: [1, 2, 3] }, U = { ...u, accent: true };
  const b: RhythmStep = { action: "bass" }, B = { ...b, accent: true };
  const m: RhythmStep = { action: "mute", accent: true };
  const s: RhythmStep = { action: "skip" }, h: RhythmStep = { action: "hold" };
  const pick = (...strings: number[]): RhythmStep => ({ action: "pluck", strings });
  const one = pick(1), two = pick(2), three = pick(3), pair = pick(2, 1), triad = pick(3, 2, 1);
  const preset = (key: string, name: string, stepTicks: number, steps: RhythmStep[]) => ({
    id: `preset:${meter}:${key}`, name, meter, stepTicks,
    // Repeated symbols are independent, including their nested string lists.
    steps: steps.map(step => structuredClone(step)),
  });
  if (meter === "4/4") return [
    preset("steady", "四拍下扫", 24, [D, d, D, d]),
    preset("folk", "民谣六扫", 12, [D, s, d, u, s, U, d, u]),
    preset("offbeat", "反拍切分", 12, [D, h, s, U, h, u, d, u]),
    preset("backbeat", "二四拍切音", 12, [D, u, m, u, s, U, m, u]),
    preset("arpeggio", "八音分解", 12, [B, three, two, three, { ...one, accent: true }, three, two, three]),
    preset("pinch", "低音与同拨", 12, [B, pair, three, pair, b, triad, s, pair]),
    preset("swing", "三连音摇摆", 8, [D, s, u, d, s, u, D, s, u, d, s, u]),
    preset("pop", "流行十六分", 6, [D, s, d, u, s, u, d, u, s, U, d, u, d, h, s, u]),
  ];
  if (meter === "3/4") return [
    preset("steady", "强弱弱下扫", 24, [D, d, d]),
    preset("folk", "民谣圆舞曲", 12, [B, h, d, u, d, u]),
    preset("offbeat", "圆舞切分", 12, [D, s, s, U, d, u]),
    preset("backbeat", "二三拍切音", 12, [D, u, m, u, m, u]),
    preset("arpeggio", "回旋分解", 12, [B, three, two, one, two, three]),
    preset("pinch", "圆舞同拨", 12, [B, h, triad, h, triad, h]),
    preset("swing", "三连音分解", 8, [B, three, two, one, two, three, pair, two, three]),
    preset("pop", "轻快三拍", 6, [D, s, d, u, d, h, s, u, d, u, d, u]),
  ];
  return [
    preset("steady", "两组长下扫", 12, [D, h, h, D, h, h]),
    preset("folk", "民谣摇曳", 12, [D, s, u, D, s, u]),
    preset("offbeat", "延音切分", 12, [D, h, U, s, d, u]),
    preset("backbeat", "三六拍切音", 12, [D, u, m, d, u, m]),
    preset("arpeggio", "六拍分解", 12, [B, three, two, { ...one, accent: true }, two, three]),
    preset("pinch", "摇篮同拨", 12, [B, three, pair, B, three, triad]),
    preset("pop", "交替十六分", 6, [D, s, d, u, s, u, D, h, s, u, d, u]),
    preset("swing", "三连音流动", 4, [
      B, three, two, one, three, two, three, two, one,
      B, two, three, one, two, three, two, three, two,
    ]),
  ];
}

const chordSchema = z.object({
  name: z.string().trim().min(1).max(40),
  frets: z.array(z.number().int().min(-1).max(24)).length(6).refine(a => a.some(f => f >= 0)),
  fingers: z.array(z.number().int().min(0).max(4)).length(6),
});

function patternErrors(error: z.ZodError): string[] {
  return [...new Set(error.issues.map(issue => {
    const index = issue.path[1];
    const message = issue.code === "custom" || issue.path[0] === "name" &&
      (issue.code === "too_small" || issue.code === "too_big")
      ? issue.message : "节奏型数据有误，请检查动作和弦号。";
    return typeof index === "number" ? `第 ${index + 1} 格，${message}` : message;
  }))];
}

export function patternMusic(pattern: RhythmPattern, chord: Chord, bpm: number) {
  const errors: string[] = [], accents: number[] = [], muted: number[] = [];
  const music: Arrangement = { ...EMPTY_ARRANGEMENT, sections: [] };
  const result = { music, accents, muted, errors };
  const parsed = patternSchema.safeParse(pattern);
  const voicing = chordSchema.safeParse(chord);
  if (!parsed.success) errors.push(...patternErrors(parsed.error));
  if (!voicing.success) errors.push("请选择至少有一根可弹弦的和弦。");
  if (!Number.isInteger(bpm) || bpm < 30 || bpm > 240) errors.push("速度应为 30 至 240 的整数。");
  if (!parsed.success || !voicing.success || errors.length) return result;

  const { meter, steps, stepTicks, name } = parsed.data;
  const available = voicing.data.frets.flatMap((f, i) => f >= 0 ? [6 - i] : []);
  const events: ArrangementEvent[] = [];
  type Note = NonNullable<ArrangementEvent["notes"]>[number];
  const ringing = new Map<number, { start: number; note: Note }>();
  steps.forEach((step, i) => {
    const tick = i * stepTicks;
    const { action } = step;
    const stroke = action === "down" || action === "up" ? action : "pluck";
    const notes: Note[] = [];
    events.push({ id: `step-${i}`, chord: voicing.data, durationTicks: stepTicks, stroke, notes });
    if (step.accent) accents.push(tick);
    // An empty stroke lets the existing sound decay. An explicit hold also
    // extends the written note lengths. A percussive hit stops every string.
    if (action === "skip") return;
    if (action === "hold") {
      for (const { start, note } of ringing.values()) note.durationTicks = tick + stepTicks - start;
      return;
    }
    if (action === "mute") {
      for (const { start, note } of ringing.values()) note.sustainTicks = tick - start;
      ringing.clear();
      muted.push(tick);
      return;
    }
    const strings = action === "bass" ? [available[0]] : step.strings ?? available;
    for (const string of strings) {
      const stringIndex = 6 - string, fret = voicing.data.frets[stringIndex];
      if (fret < 0) {
        errors.push(`第 ${i + 1} 格的 ${string} 弦在 ${voicing.data.name} 中不弹，请换弦或选自动低音。`);
        continue;
      }
      const previous = ringing.get(string);
      if (previous) previous.note.sustainTicks = tick - previous.start;
      const note: Note = {
        offsetTick: 0, stringIndex, fret, marker: "cross",
        durationTicks: stepTicks, sustainTicks: barTicks(meter) - tick,
      };
      notes.push(note);
      ringing.set(string, { start: tick, note });
    }
  });
  music.bpm = bpm;
  music.meter = meter;
  music.pattern = events.some(e => e.stroke !== "pluck") ? "strum" : "arpeggio";
  // A saved pattern can have a longer name than a score section.
  music.sections = [{ id: "rhythm", label: name.length > 30 ? "节奏型训练" : name,
    repeat: 1, bars: [{ id: "beat", events }] }];
  return result;
}

export const RHYTHM_STORAGE_KEY = "xianjian:rhythm:v1";
type PatternStore = Pick<Storage, "getItem" | "setItem">;
export const PATTERN_LIMIT = 100;
export const patternNameKey = (p: RhythmPattern) => p.meter + ":" + p.name.toLowerCase();
export const customPatternsSchema = z.array(patternSchema).max(PATTERN_LIMIT).refine(list =>
  list.every(p => p.id.startsWith("user:") && p.id.length > 5) &&
  new Set(list.map(p => p.id)).size === list.length &&
  new Set(list.map(patternNameKey)).size === list.length,
);

export function readPatterns(storage: Pick<Storage, "getItem">): RhythmPattern[] {
  let raw;
  try { raw = storage.getItem(RHYTHM_STORAGE_KEY); }
  catch { throw new Error("浏览器禁止读取本地节奏型。"); }
  if (raw === null) return [];
  try {
    if (raw.length > 256000) throw new Error();
    return customPatternsSchema.parse(JSON.parse(raw));
  } catch {
    throw new Error("本地节奏型数据异常，已停止写入以保留原数据。");
  }
}

function writePatterns(storage: PatternStore, list: RhythmPattern[]) {
  try { storage.setItem(RHYTHM_STORAGE_KEY, JSON.stringify(list)); }
  catch { throw new Error("无法保存节奏型，请检查浏览器权限和存储空间。"); }
}

export function savePattern(storage: PatternStore, pattern: RhythmPattern, replaceId?: string) {
  const parsed = patternSchema.safeParse(pattern);
  if (!parsed.success) throw new Error(patternErrors(parsed.error)[0]);
  const list = readPatterns(storage);
  const index = list.findIndex(p => p.id === replaceId);
  if (replaceId !== undefined && index < 0) throw new Error("原节奏型已不存在，请另存。");
  if (index < 0 && list.length >= PATTERN_LIMIT) throw new Error("本机最多保存 100 个节奏型。");
  if (list.some((p, i) => i !== index && patternNameKey(p) === patternNameKey(parsed.data)))
    throw new Error("这个拍号下已有同名节奏型，请换个名称。");
  const saved = { ...parsed.data, id: replaceId ?? "user:" + crypto.randomUUID() };
  if (index >= 0) list[index] = saved;
  else list.push(saved);
  writePatterns(storage, list);
  return saved;
}

export function deletePattern(storage: PatternStore, id: string) {
  const list = readPatterns(storage);
  const index = list.findIndex(p => p.id === id);
  if (index < 0) throw new Error("找不到要删除的自编节奏型。");
  list.splice(index, 1);
  writePatterns(storage, list);
}
