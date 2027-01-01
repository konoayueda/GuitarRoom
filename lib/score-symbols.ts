import { durationLabel } from "./arrangement";
import { isLinkedTechnique, techniqueNames, type GuitarTechnique } from "./guitar-expression";
export function symbolHelp(name: string, description: string, priority = 10) {
  return {
    "data-score-symbol": name,
    "data-score-explanation": description,
    "data-help-priority": priority,
  };
}
export function rhythmExplanation(ticks: number) {
  let a = ticks,
    b = 24;
  while (b) {
    [a, b] = [b, a % b];
  }
  const beats =
    ticks % 24 === 0 ? String(ticks / 24) : `${ticks / a}/${24 / a}`;
  return `${durationLabel(ticks)}，持续 ${beats} 个四分拍。`;
}
export function noteHelp(
  note: {
    stringIndex: number;
    fret: number;
    durationTicks: number;
    marker?: "cross";
    tieToNext?: boolean;
    technique?: GuitarTechnique;
    accent?: boolean;
  },
  chordName?: string,
) {
  const string = 6 - note.stringIndex;
  const emphasis = note.accent ? "这一音加重力度。" : "";
  if (note.technique === "harmonic")
    return symbolHelp("自然泛音", `轻触第 ${string} 弦第 ${note.fret} 品品丝正上方，拨弦后立即抬指。` + emphasis, 30);
  if (note.technique === "mute")
    return symbolHelp("切音", "右手轻拍并止住琴弦，发出短促的打击声。" + emphasis, 30);
  const name =
    note.marker === "cross"
      ? "× 按和弦拨弦"
      : note.fret === 0
        ? "0 空弦"
        : `${note.fret} 品`;
  const action =
    note.marker === "cross"
      ? note.fret < 0
        ? "请先补全当前和弦在这根弦上的按法。"
        : `按好${chordName ? " " + chordName + " " : ""}和弦，拨响第 ${string} 弦（${note.fret === 0 ? "空弦" : note.fret + " 品"}）。`
      : `拨响第 ${string} 弦，${note.fret === 0 ? "左手不按品位" : "按第 " + note.fret + " 品（相对变调夹）"}。`;
  return symbolHelp(
    (note.technique ? techniqueNames[note.technique] + " · " : "") + name,
    (isLinkedTechnique(note.technique)
      ? `从同弦前音${note.technique === "hammer" ? "击到" : note.technique === "pull" ? "勾到" : "滑到"}第 ${string} 弦 ${note.fret} 品，无需重新拨弦。`
      : (note.technique === "palm" ? "掌根轻贴琴桥附近的弦，缩短余音。" : "") + action) +
      emphasis +
      rhythmExplanation(note.durationTicks) +
      (note.tieToNext ? "与后一个同音相连，只在这里拨弦一次。" : ""),
    30,
  );
}
