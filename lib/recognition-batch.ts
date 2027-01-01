import { EMPTY_ARRANGEMENT } from "./arrangement";
import {
  appendRecognizedSection, recognitionIssues, type RecognitionDraft, type RecognizedBar,
} from "./recognition";

// Each source image belongs to one staff. Bars share that reference, never the
// recognition job or the whole page. Sources stay in the in-memory draft only.
export function mergeRecognitions(rows: RecognitionDraft[], previous?: RecognitionDraft): RecognitionDraft {
  const first = previous ?? rows[0];
  if (!first || !rows.length || rows.some(row => !row.bars.length))
    throw new Error("请至少选择一行有小节的识别结果。");
  const bars = [...(previous?.bars ?? [])];
  const warnings = new Set(previous?.warnings ?? []);
  for (const row of rows) {
    if (row.meter !== first.meter) throw new Error("请使用相同拍号再合并识别草稿。");
    const { id, bars: additions, warnings: notices, meter, ...source } = row;
    if (!id || !meter || !source.pageId) throw new Error("缺少原谱页信息。");
    for (const bar of additions) bars.push({ ...bar, source: bar.source ?? source });
    for (const warning of notices) warnings.add(warning);
  }
  if (bars.length > 32) throw new Error("每段最多 32 小节，请减少选中的谱行或先加入现有草稿。");
  if (new Set(bars.map(bar => bar.id)).size !== bars.length)
    throw new Error("同一批结果不能重复加入。");
  return { ...first, id: crypto.randomUUID(), bars, warnings: [...warnings] };
}

export function previewRecognition(draft: RecognitionDraft, bar: RecognizedBar, bpm: number) {
  // Audition does not confirm the original bar. All structural checks still run.
  const single = { ...draft, bars: [{ ...bar, rhythmConfirmed: true, notesConfirmed: true }] };
  const issue = recognitionIssues(single)[0];
  if (issue) return { issue: issue.replace(/^第 1 小节/, "本小节") };
  if (!bar.notes.length) return { issue: "本小节没有可试听的音符。" };
  return { music: appendRecognizedSection({ ...EMPTY_ARRANGEMENT, bpm }, single) };
}

// Only transfer chord names, and leave an explicit gap for missing measures.
// The user chooses new voicings and a rhythm before generating accompaniment.
export function suggestedProgression(bars: RecognizedBar[]): string {
  if (!bars.some(bar => bar.chordName || bar.chordChanges?.some(c => c.chordName))) return "";
  const label = (name: string) => /^[^\s,，、|｜]+$/.test(name.trim()) ? name.trim() : "?";
  const text = bars.map(bar => [
    label(bar.chordName),
    ...[...(bar.chordChanges ?? [])]
      .sort((a, b) => (a.tick ?? Infinity) - (b.tick ?? Infinity))
      .map(c => label(c.chordName)),
  ].join(" ")).join(" | ");
  return bars.length === 1 && bars[0].chordChanges?.length ? "| " + text + " |" : text;
}
