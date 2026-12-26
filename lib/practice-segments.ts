import { z } from "zod";
import type { Score } from "./models";
import { sampleArrangement } from "./arrangement";

const key = z.string().min(1).max(100);
const pageAnchorSchema = z.object({
  pageId: key,
  fraction: z.number().finite().min(0).max(1),
  rotation: z.number().int().min(0).max(270).multipleOf(90),
}).strict();

export const originalSpanSchema = z.object({
  mode: z.literal("score"),
  a: pageAnchorSchema,
  b: pageAnchorSchema,
  speed: z.number().finite().min(2).max(90),
  zoom: z.string().refine(v => ["75", "100", "125", "150"].includes(v)),
  delay: z.string().refine(v => ["0", "3", "5"].includes(v)),
  loop: z.boolean(),
}).strict();

const arrangementSpanSchema = z.object({
  mode: z.literal("read"),
  from: key,
  to: key,
  example: z.boolean(),
  loop: z.boolean(),
  rate: z.number().refine(n => [0.5, 0.75, 1].includes(n)),
  part: z.enum(["both", "guitar", "vocal"]),
  countIn: z.union([z.literal(0), z.literal(1), z.literal(2)]),
}).strict();

const identity = { id: key, name: z.string().trim().min(1).max(40) };
export const practiceSegmentSchema = z.discriminatedUnion("mode", [
  originalSpanSchema.extend(identity),
  arrangementSpanSchema.extend(identity),
]);

export type PageAnchor = z.infer<typeof pageAnchorSchema>;
export type PracticeSpan = z.infer<typeof originalSpanSchema> | z.infer<typeof arrangementSpanSchema>;
export type PracticeSegment = z.infer<typeof practiceSegmentSchema>;
export type SaveSegments = (next: PracticeSegment[]) => Promise<void>;

// Preview examples are regenerated on open. Do not anchor a bookmark to a
// randomly generated bar ID, or write the example into the user's score.
export function practiceExample(demoId: number, pageId: string) {
  const value = sampleArrangement(demoId, pageId);
  let i = 0;
  for (const section of value.sections) {
    for (const bar of section.bars) bar.id = `example-${demoId}-${++i}`;
  }
  return value;
}

export function practiceArrangement(score: Score, example: boolean) {
  if (!example) return score.arrangement;
  const demo = score.demoId ?? score.pages[0]?.demo;
  if (score.arrangement || demo === undefined) return;
  return practiceExample(demo, score.pages[0].id);
}

export function segmentProblem(score: Score, span: PracticeSpan): string | undefined {
  if (span.mode === "score") {
    const a = score.pages.findIndex(p => p.id === span.a.pageId);
    const b = score.pages.findIndex(p => p.id === span.b.pageId);
    if (a < 0 || b < 0) return "原谱页已不存在，请重新选点。";
    if (score.pages[a].rotation !== span.a.rotation || score.pages[b].rotation !== span.b.rotation)
      return "原谱页已旋转，请重新选点。";
    if (b < a || (a === b && span.b.fraction <= span.a.fraction))
      return "B 点需在 A 点之后，请检查页序或重新选点。";
    return;
  }
  const arrangement = practiceArrangement(score, span.example);
  if (!arrangement) return span.example ? "示范已换成自己的编排，请重选小节。" : "找不到已保存的编排。";
  const bars = arrangement.sections.flatMap(s => s.bars);
  const first = bars.findIndex(b => b.id === span.from);
  const last = bars.findIndex(b => b.id === span.to);
  if (first < 0 || last < first) return "小节已删除或顺序已改变，请重新选择。";
}

function sameAnchor(left: PageAnchor, right: PageAnchor) {
  return left.pageId === right.pageId && left.rotation === right.rotation &&
    Math.abs(left.fraction - right.fraction) < 1e-6;
}

export function matchingSegment(score: Score, span?: PracticeSpan, preferredId?: string) {
  if (!span) return;
  const matches = (s: PracticeSegment) => {
    if (s.loop !== span.loop) return false;
    if (span.mode === "score")
      return s.mode === "score" && sameAnchor(s.a, span.a) && sameAnchor(s.b, span.b) &&
        s.speed === span.speed && s.delay === span.delay && s.zoom === span.zoom;
    return s.mode === "read" && s.example === span.example && s.from === span.from &&
      s.to === span.to && s.rate === span.rate && s.part === span.part && s.countIn === span.countIn;
  };
  const preferred = preferredId && score.practiceSegments?.find(s => s.id === preferredId);
  return preferred && matches(preferred) ? preferred : score.practiceSegments?.find(matches);
}

export function spanLabel(score: Score, span: PracticeSpan) {
  if (span.mode === "score") {
    const point = (p: PageAnchor) =>
      "第 " + (score.pages.findIndex(page => page.id === p.pageId) + 1) + " 页 " +
      Math.round(p.fraction * 100) + "%";
    return point(span.a) + " → " + point(span.b);
  }
  const arrangement = practiceArrangement(score, span.example);
  const bars = arrangement?.sections.flatMap(s => s.bars) ?? [];
  const first = bars.findIndex(b => b.id === span.from) + 1;
  const last = bars.findIndex(b => b.id === span.to) + 1;
  return "第 " + first + (first === last ? "" : "–" + last) + " 小节";
}
