import type { WrittenNote } from "./arrangement";

export const guitarTechniques = ["hammer", "pull", "slide", "harmonic", "palm", "mute"] as const;
export type GuitarTechnique = (typeof guitarTechniques)[number];
export const techniqueNames = {
  hammer: "击弦", pull: "勾弦", slide: "滑音", harmonic: "自然泛音", palm: "掌根闷音", mute: "切音",
} as const;
export const techniqueMarks = {
  hammer: "H", pull: "P", slide: "S", harmonic: "◇", palm: "PM", mute: "切",
} as const;
export const toneNames = { steel: "钢弦", nylon: "尼龙弦", clean: "清音电吉他" } as const;
export const techniqueLegend = "H 击弦 · P 勾弦 · S 滑音 · ◇ 泛音 · PM 闷音 · 切 止弦 · > 重音";
export const isLinkedTechnique = (technique?: GuitarTechnique) =>
  technique === "hammer" || technique === "pull" || technique === "slide";

/** Semitones above the open string at each supported touch point. */
export const naturalHarmonics: Readonly<Partial<Record<number, number>>> = {
  5: 24, 7: 19, 12: 12,
};

export function expressionFields(n: { technique?: GuitarTechnique; accent?: boolean }) {
  return {
    ...(n.technique ? { technique: n.technique } : {}),
    ...(n.accent ? { accent: true } : {}),
  };
}

/** Linked techniques belong to the destination, in written (not repeated) order. */
export function expressionIssue(
  note: WrittenNote,
  previous: WrittenNote | undefined,
  technique: GuitarTechnique | undefined,
  simultaneous: boolean,
  accent = note.accent,
) {
  if (previous?.tieToNext && previous.startTick + previous.durationTicks === note.startTick &&
      previous.fret === note.fret && (technique || accent))
    return "续音不重新起音，请选延音的第一个音。";
  if (technique === "mute") {
    if (simultaneous) return "切音会止住全部琴弦，请在单独的拍位写一个音。";
    if (note.tieToNext) return "请先取消延音，再改为切音。";
    return;
  }
  if (technique === "harmonic") {
    if (note.marker || !naturalHarmonics[note.fret])
      return "自然泛音请用数字填写相对变调夹的 5、7 或 12 品。";
    if (note.tieToNext) return "请先断开延音，再标记自然泛音。";
    return;
  }
  if (!isLinkedTechnique(technique)) return;
  if (!previous || previous.startTick + previous.durationTicks !== note.startTick)
    return "需要同一根弦上紧挨着的前音，两音之间不能留空拍。";
  if (previous.technique === "palm" || previous.technique === "mute" ||
      previous.technique === "harmonic" || previous.fret < 0)
    return "前音需要正常发声，不能是闷音、切音或泛音。";
  if (technique === "hammer" && previous.fret >= note.fret)
    return "击弦的目标品位要高于前音。";
  if (technique === "pull" && previous.fret <= note.fret)
    return "勾弦的目标品位要低于前音。";
  if (technique === "slide" && (!previous.fret || !note.fret || previous.fret === note.fret))
    return "滑音需要两个不同的按弦品位，不能用空弦。";
}

export function expressionIssues(notes: WrittenNote[]) {
  const issues = new Map<WrittenNote, string>();
  const last = new Map<number, WrittenNote>();
  for (const [i, note] of notes.entries()) {
    const previous = last.get(note.stringIndex);
    if (note.technique || note.accent) {
      const simultaneous = notes[i - 1]?.startTick === note.startTick ||
        notes[i + 1]?.startTick === note.startTick;
      const reason = expressionIssue(note, previous, note.technique, simultaneous);
      if (reason) issues.set(note, reason);
    }
    if (note.technique === "mute") {
      for (const source of last.values()) {
        if (source.tieToNext && source.startTick + source.durationTicks > note.startTick)
          issues.set(note, "切音会中断其他弦的延音，请先断开延音。");
      }
      last.clear();
    } else last.set(note.stringIndex, note);
  }
  return issues;
}
