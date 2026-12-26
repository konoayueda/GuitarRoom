type ScrollArea = Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight">;

// Preserve the fractional distance between frames even when scrollTop is
// rounded to device pixels. A manual scroll sets a new starting position.
export function createReadingScroll(area: ScrollArea) {
  let position = area.scrollTop;
  let displayed = position;
  return (elapsedMs: number) => {
    if (area.scrollTop !== displayed) position = area.scrollTop;
    position += (Math.max(0, Math.min(80, elapsedMs)) * 24) / 1000;
    area.scrollTop = position;
    displayed = area.scrollTop;
    return displayed + area.clientHeight >= area.scrollHeight - 1;
  };
}
