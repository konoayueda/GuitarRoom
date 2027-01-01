import { barTicks, listBars, makeBar, type Arrangement, type ArrangementEvent } from "./arrangement";
import type { GuitarTechnique } from "./guitar-expression";

type StudyStep = [stringIndex: number, fret: number, technique?: GuitarTechnique, accent?: boolean];

/** Four short phrases, playable in first position except for the harmonic nodes. */
export function appendTechniqueStudy(music: Arrangement, pageId: string): Arrangement {
  if (music.sections.length >= 16 || listBars(music).length > 124)
    throw Error("需要一个新段落和四个小节，请先腾出空间。");
  const phrases: StudyStep[][] = [
    [[5, 1], [5, 3, "hammer"], [5, 1, "pull"], [5, 3, "slide"],
      [5, 5, "slide"], [5, 3, "pull"], [5, 1], [5, 0, "pull"]],
    [[4, 0], [4, 1, "hammer"], [4, 3, "hammer"], [4, 1, "pull"],
      [4, 0, "pull"], [3, 2], [3, 0, "pull"], [2, 2]],
    [[0, 0, "palm", true], [0, 0, "palm"], [2, 0, "mute"], [1, 2],
      [0, 0, "palm", true], [0, 0, "palm"], [2, 0, "mute"], [1, 2]],
    [[0, 12, "harmonic"], [1, 12, "harmonic"], [2, 12, "harmonic"], [3, 12, "harmonic"],
      [4, 7, "harmonic"], [5, 5, "harmonic"], [5, 7, "harmonic"], [5, 12, "harmonic"]],
  ];
  const bars = phrases.map(steps => {
    const bar = makeBar(music.meter, pageId);
    bar.events[0].notes = steps.slice(0, barTicks(music.meter) / 12)
      .map(([stringIndex, fret, technique, accent], i): NonNullable<ArrangementEvent["notes"]>[number] => ({
        stringIndex, fret, offsetTick: i * 12, durationTicks: 12,
        ...(technique ? { technique } : {}),
        ...(accent ? { accent } : {}),
      }));
    return bar;
  });
  return {
    ...music,
    sections: [...music.sections, { id: crypto.randomUUID(), label: "技巧练习", repeat: 1, bars }],
  };
}
