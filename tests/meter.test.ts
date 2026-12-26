import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_ARRANGEMENT,
  arrangementSchema,
  makeBar,
  makeEvent,
  type Arrangement,
  type ArrangementBar,
} from "../lib/arrangement";
import { changeArrangementMeter } from "../lib/arrangement-meter";
import { createReadingScroll } from "../lib/arrangement-scroll";
import { CHORDS } from "../lib/chords";

function score(meter: Arrangement["meter"], ...bars: ArrangementBar[]): Arrangement {
  return {
    ...EMPTY_ARRANGEMENT,
    meter,
    sections: [{ id: "section", label: "A", repeat: 1, bars }],
  };
}

function convert(source: Arrangement, meter: Arrangement["meter"]) {
  const result = changeArrangementMeter(source, meter);
  assert.ok(result.ok, !result.ok ? result.message : undefined);
  arrangementSchema.parse(result.arrangement);
  return result.arrangement;
}

function refused(source: Arrangement, meter: Arrangement["meter"], reason: RegExp) {
  const original = structuredClone(source);
  arrangementSchema.parse(source);
  const result = changeArrangementMeter(source, meter);
  assert.ok(!result.ok);
  assert.match(result.message, reason);
  assert.deepEqual(source, original);
  assert.equal(convert(source, source.meter), source);
  return result;
}

for (const meter of ["3/4", "6/8"] as const) {
  test(`4/4 → ${meter} keeps fourth-beat guitar and vocal notes intact`, () => {
    const bar = makeBar("4/4");
    bar.events[0].notes = [
      { offsetTick: 72, stringIndex: 0, fret: 3, durationTicks: 24 },
    ];
    bar.vocalNotes = [{ id: "v", tick: 72, degree: 3, octave: 0, durationTicks: 24 }];
    const source = score("4/4", makeBar("4/4"), bar);
    const result = refused(source, meter, /第 2 小节.*唱音/);
    assert.equal(result.barId, bar.id);
    delete bar.vocalNotes;
    refused(source, meter, /第 2 小节.*吉他/);
  });
}

test("shrinking checks lyrics, chord-only events and generated notes", () => {
  const bar = makeBar("4/4");
  bar.lyrics = [{ tick: 72, verse: 0, text: "词" }];
  const source = score("4/4", bar);
  refused(source, "3/4", /歌词/);
  delete bar.lyrics;
  bar.events = [makeEvent(null, 72), { ...makeEvent(CHORDS[0], 24), notes: [] }];
  refused(source, "3/4", /和弦/);
  bar.events = [makeEvent(CHORDS[0], 96)];
  for (const pattern of ["strum", "arpeggio"] as const)
    refused({ ...source, pattern }, "3/4", /吉他/);
});

test("shrinking cannot truncate held notes or natural sustain", () => {
  const bar = makeBar("4/4");
  const note = { offsetTick: 60, stringIndex: 4, fret: 1 };
  for (const timing of [{}, { durationTicks: 24 }, { durationTicks: 12, sustainTicks: 18 }]) {
    bar.events[0].notes = [{ ...note, ...timing }];
    refused(score("4/4", bar), "6/8", /吉他/);
  }
});

test("adding a rest cannot split a cross-bar vocal or guitar tie", () => {
  const first = makeBar("3/4"), second = makeBar("3/4");
  const source = score("3/4", first, second);
  const note = { offsetTick: 0, stringIndex: 2, fret: 1, durationTicks: 72 };
  first.events[0].notes = [{ ...note, tieToNext: true }];
  second.events[0].notes = [note];
  refused(source, "4/4", /吉他延音/);
  const vocal = { id: "a", degree: 3, tick: 0, octave: 0, durationTicks: 72 };
  first.vocalNotes = [{ ...vocal, tieToNext: true }];
  second.vocalNotes = [{ ...vocal, id: "b" }];
  refused(source, "4/4", /唱音延音/);
  assert.deepEqual(convert(source, "6/8"), { ...source, meter: "6/8" });
});

test("empty bars and trailing silence resize without moving any written content", () => {
  const bar = makeBar("4/4", "page");
  bar.events[0].notes = [
    { offsetTick: 48, stringIndex: 3, fret: 5, durationTicks: 24 },
  ];
  bar.vocalNotes = [{ id: "v", tick: 60, degree: 2, octave: 1, durationTicks: 12 }];
  bar.lyrics = [{ tick: 60, text: "词", verse: 0, vocalNoteId: "v" }];
  const original = score("4/4", bar, makeBar("4/4"));
  const shorter = convert(original, "3/4");
  const edited = shorter.sections[0].bars[0];
  assert.deepEqual(edited, { ...bar, events: [{ ...bar.events[0], durationTicks: 72 }] });
  assert.equal(bar.events[0].durationTicks, 96);
  const longer = convert(shorter, "4/4");
  const events = longer.sections[0].bars[0].events;
  assert.deepEqual(events[0], edited.events[0]);
  assert.equal(events[1].durationTicks, 24);
  assert.equal(events[1].chord, null);
  assert.deepEqual(longer.sections[0].bars[1], original.sections[0].bars[1]);
  assert.deepEqual(convert(longer, "3/4"), shorter);
});

test("reading advances 24 px/s with rounded positions and follows manual scroll", () => {
  for (const hz of [60, 120, 144]) {
    let top = 0;
    const area = {
      get scrollTop() { return top; },
      set scrollTop(value: number) { top = Math.round(value); },
      clientHeight: 100,
      scrollHeight: 500,
    };
    const advance = createReadingScroll(area);
    for (let i = 0; i < hz; i++) assert.equal(advance(1000 / hz), false);
    assert.equal(top, 24);
    area.scrollTop = 200;
    assert.equal(advance(10_000), false);
    assert.equal(top, 202);
    area.scrollTop = 398;
    assert.equal(advance(80), true);
  }
});
