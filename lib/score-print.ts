import type { Arrangement } from "./arrangement";

// CSS pixels at 96 dpi. Round A4 down to avoid an extra page from fractional
// device pixels. The title, footer and margins stay outside the music area.
export const PRINT_PAPER_WIDTH = 792;
export const PRINT_PAPER_HEIGHT = 1120;
export const PRINT_MUSIC_WIDTH = PRINT_PAPER_WIDTH - 2 * 48;
export const PRINT_MUSIC_HEIGHT = 920;
const ROW_HEADING = 32;

type Dimensions = { width: number; height: number };

/** Place whole systems, including the caption, in reading order. A short final
 * system keeps the preceding scale. A dense system shrinks to fit both axes. */
export function paginateScore<T extends Dimensions>(systems: T[], layoutWidth: number) {
  type Row = { system: T; width: number; height: number; shrink: boolean };
  const pages: Row[][] = [];
  let remaining = 0;
  for (const system of systems) {
    const scale = Math.min(
      PRINT_MUSIC_WIDTH / Math.max(system.width, layoutWidth),
      (PRINT_MUSIC_HEIGHT - ROW_HEADING) / system.height,
    );
    const height = Math.min(PRINT_MUSIC_HEIGHT, Math.ceil(system.height * scale) + ROW_HEADING);
    if (height > remaining) {
      pages.push([]);
      remaining = PRINT_MUSIC_HEIGHT;
    }
    pages.at(-1)!.push({
      system,
      height,
      width: system.width * scale,
      shrink: scale < 0.4,
    });
    remaining -= height;
  }
  return pages;
}

/** Hide unused lyric lanes on paper, leaving lyrics and their anchors in the
 * source score unchanged. Vocal data is needed for melismas even if hidden. */
export function printArrangement(music: Arrangement, lyrics: boolean): Arrangement {
  return {
    ...music,
    lyricLineCount: 1,
    sections: lyrics ? music.sections : music.sections.map(section => ({
      ...section,
      bars: section.bars.map(bar => ({ ...bar, lyrics: [] })),
    })),
  };
}
