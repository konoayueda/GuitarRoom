import type { Score } from "./models";
import {
  originalSpanSchema, practiceArrangement, segmentProblem, spanLabel,
  type PracticeSegment, type PracticeSpan,
} from "./practice-segments";
export { practiceExample } from "./practice-segments";

type Location = {
  mode: "score" | "read";
  example?: boolean;
  pageId?: string;
  performance?: boolean;
  from?: string;
  to?: string;
  rate?: number;
  part?: "both" | "guitar" | "vocal";
  loop?: boolean;
  countIn?: 0 | 1 | 2;
  segmentId?: string;
  original?: Extract<PracticeSpan, { mode: "score" }>;
};
export type PracticePosition = Location & { at: number; label: string };
const key = (id: string) => "xianjian:practice:" + id;

export function segmentPosition(
  score: Score, segment: PracticeSegment, at = 0,
): PracticePosition | undefined {
  if (segmentProblem(score, segment)) return;
  const label = segment.name + " · " + spanLabel(score, segment);
  if (segment.mode === "score") {
    const { a, b, speed, delay, zoom, loop } = segment;
    return {
      mode: "score", performance: true, pageId: a.pageId, at,
      original: { mode: "score", a, b, speed, zoom, delay, loop },
      segmentId: segment.id, label: label + " · " + speed + " px/s",
    };
  }
  const { from, to, example, rate, part, loop, countIn } = segment;
  const bpm = practiceArrangement(score, example)!.bpm * rate;
  return { mode: "read", at, segmentId: segment.id, from, to, example, rate, part, loop, countIn,
    label: label + " · " + bpm + " BPM" };
}

export function rememberPractice(score: Score, location: Location) {
  try {
    localStorage.setItem(key(score.id), JSON.stringify({
      ...location, createdAt: score.createdAt, at: Date.now(),
    }));
  } catch { /* The practice session also works without local preferences. */ }
}

export function clearPractice(id: string) {
  try { localStorage.removeItem(key(id)); } catch { /* No browser storage. */ }
}

export function readPracticePosition(score: Score): PracticePosition | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(key(score.id)) ?? "null");
    if (!saved || !Number.isFinite(saved.at) ||
        (saved.createdAt && saved.createdAt !== score.createdAt)) return;
    const { at } = saved;
    // Renaming a saved segment keeps its link. Never resurrect a removed one.
    if (saved.segmentId) {
      const segment = score.practiceSegments?.find(item => item.id === saved.segmentId);
      if (!segment) return;
      return segmentPosition(score, segment, at);
    }
    if (saved.mode === "score") {
      if (saved.performance && saved.original) {
        const parsed = originalSpanSchema.safeParse(saved.original);
        if (!parsed.success || segmentProblem(score, parsed.data)) return;
        const original = parsed.data;
        return {
          at, mode: "score", performance: true, original, pageId: original.a.pageId,
          label: "原谱 A/B · " + spanLabel(score, original) + " · " + original.speed + " px/s",
        };
      }
      const i = score.pages.findIndex(p => p.id === saved.pageId);
      if (i < 0) return;
      return {
        at, mode: "score", pageId: score.pages[i].id, performance: !!saved.performance,
        label: (saved.performance ? "演奏阅读" : "原谱") + " · 第 " + (i + 1) + " 页",
      };
    }
    if (saved.mode !== "read") return;
    const arrangement = practiceArrangement(score, !!saved.example);
    if (!arrangement || !!saved.from !== !!saved.to) return;
    const bars = arrangement.sections.flatMap(s => s.bars);
    const first = saved.from ? bars.findIndex(b => b.id === saved.from) : 0;
    const last = saved.to ? bars.findIndex(b => b.id === saved.to) : bars.length - 1;
    if (first < 0 || last < first || last >= bars.length) return;
    const rate = [0.5, 0.75, 1].includes(saved.rate) ? Number(saved.rate) : 1;
    const part = saved.part === "guitar" || saved.part === "vocal" ? saved.part : "both";
    const span = saved.from
      ? "第 " + (first + 1) + (first === last ? "" : "–" + (last + 1)) + " 小节"
      : "整曲";
    return {
      mode: "read", at, rate, part, loop: !!saved.loop, example: !!saved.example,
      countIn: saved.countIn === 0 || saved.countIn === 2 ? saved.countIn : 1,
      from: saved.from ? bars[first].id : undefined,
      to: saved.to ? bars[last].id : undefined,
      label: "跟练 · " + span + " · " + arrangement.bpm * rate + " BPM",
    };
  } catch { return; }
}
