import {
  barTicks,
  eventAttacks,
  makeEvent,
  type Arrangement,
  type ArrangementBar,
  type ArrangementEvent,
} from "./arrangement";
import { isLinkedTechnique } from "./guitar-expression";

type MeterChange =
  | { ok: true; arrangement: Arrangement }
  | { ok: false; barId: string; message: string };

// Keep each onset in its original bar. Only silence at the end of a bar
// may be added or removed. In particular, never "repair" a shortened note.
export function changeArrangementMeter(
  source: Arrangement,
  meter: Arrangement["meter"],
): MeterChange {
  if (source.meter === meter) return { ok: true, arrangement: source };
  const oldSize = barTicks(source.meter);
  const size = barTicks(meter);
  if (size === oldSize)
    return { ok: true, arrangement: { ...source, meter } };

  const sections: Arrangement["sections"] = [];
  let number = 0;
  for (const section of source.sections) {
    const bars: ArrangementBar[] = [];
    for (const bar of section.bars) {
      number++;
      const conflict = (reason: string): MeterChange => ({
        ok: false,
        barId: bar.id,
        message: `第 ${number} 小节${reason}，请先调整该小节。拍号仍为 ${source.meter}。`,
      });
      for (const note of bar.vocalNotes ?? []) {
        const end = note.tick + note.durationTicks;
        if (end > size) return conflict(`的唱音超出 ${meter} 的范围`);
        if (note.tieToNext && end === oldSize)
          return conflict("的跨小节唱音延音会被断开");
      }
      if (bar.lyrics?.some((lyric) => lyric.tick >= size))
        return conflict(`的歌词起唱位置超出 ${meter} 的范围`);

      const events: ArrangementEvent[] = [];
      let offset = 0;
      for (const event of bar.events) {
        if (offset >= size && event.chord)
          return conflict(`的和弦位置超出 ${meter} 的范围`);
        // Include auto-accompaniment, legacy implicit durations and natural
        // sustain. A note may outlast its chord event.
        for (const note of eventAttacks(event, source.pattern)) {
          const start = offset + note.offsetTick;
          if (start === 0 && isLinkedTechnique(note.technique))
            return conflict("的跨小节演奏技巧会被断开");
          if (start + Math.max(note.durationTicks, note.gateTicks) > size)
            return conflict(`的吉他音超出 ${meter} 的范围`);
          if (note.tieToNext && start + note.durationTicks === oldSize)
            return conflict("的跨小节吉他延音会被断开");
        }
        if (offset < size)
          events.push(
            offset + event.durationTicks <= size
              ? event
              : { ...event, durationTicks: size - offset },
          );
        offset += event.durationTicks;
      }
      if (offset < size) {
        const last = events.at(-1);
        if (last && !last.chord && !last.notes?.length)
          events[events.length - 1] = {
            ...last,
            durationTicks: last.durationTicks + size - offset,
          };
        else events.push(makeEvent(null, size - offset));
      }
      bars.push({ ...bar, events });
    }
    sections.push({ ...section, bars });
  }
  return { ok: true, arrangement: { ...source, meter, sections } };
}
