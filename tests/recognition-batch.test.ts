import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_ARRANGEMENT, arrangementSchema, buildPlayback, buildPlaybackAttacks,
} from "../lib/arrangement";
import {
  appendRecognizedSection, recognitionIssues, type RecognitionDraft, type RecognizedNote,
} from "../lib/recognition";
import { mergeRecognitions, previewRecognition, suggestedProgression } from "../lib/recognition-batch";
import { parseProgression } from "../lib/auto-accompaniment";
import { headerWords } from "../lib/tab-labels";

function note(tick: number, fret = 1): RecognizedNote {
  return {
    id: crypto.randomUUID(), x: 0.25, y: 0.5, w: 0.01, h: 0.1, tick,
    stringIndex: 4, fret, confidence: 90, reviewed: true,
  };
}
function row(pageNumber = 1, line = 1): RecognitionDraft {
  return {
    id: crypto.randomUUID(), pageNumber, pageId: "sheet-" + pageNumber,
    line, rect: { x: 0, y: 0.1 * line, w: 1, h: 0.1 },
    width: 1600, height: 190, rotation: 0, image: "crop-" + pageNumber + "-" + line,
    meter: "4/4", warnings: ["请核对拍点"],
    bars: [{
      id: crypto.randomUUID(), x: 0, w: 1, notes: [note(0), note(4)],
      rhythmConfirmed: true, notesConfirmed: true, chordName: "C",
    }],
  };
}

test("按选中顺序合并谱行，再追加第二页，保留原图、手工校对和每小节的来源", () => {
  const earlier = row(1, 2);
  earlier.bars[0].notes[0].fret = 12;
  const first = mergeRecognitions([earlier, row(1, 4)]);
  const before = structuredClone(first);
  const all = mergeRecognitions([row(2, 1)], first);
  assert.notEqual(all.id, first.id);
  assert.deepEqual(first, before);
  assert.deepEqual(all.bars.map(b => b.source?.image), ["crop-1-2", "crop-1-4", "crop-2-1"]);
  assert.equal(all.warnings.length, 1);
  const next = appendRecognizedSection(EMPTY_ARRANGEMENT, all);
  assert.equal(next.sections[0].bars[0].events[0].notes![0].fret, 12);
  assert.deepEqual(next.sections[0].bars.map(b => b.pageId), ["sheet-1", "sheet-1", "sheet-2"]);
  assert.ok(!JSON.stringify(next).includes("crop-"));
  assert.equal(arrangementSchema.safeParse(next).success, true);
});

test("单行框选草稿可追加页扫描，空行、重复结果、拍号冲突及超过 32 小节时原稿不变", () => {
  const previous = row(2);
  const before = structuredClone(previous);
  assert.equal(mergeRecognitions([row(3)], previous).bars.length, 2);
  assert.throws(() => mergeRecognitions([], previous), /选择/);
  assert.throws(() => mergeRecognitions([{ ...row(), bars: [] }]), /选择/);
  assert.throws(() => mergeRecognitions([previous], previous), /重复/);
  assert.throws(() => mergeRecognitions([{ ...row(), meter: "3/4" }], previous), /拍号/);
  const rows = Array.from({ length: 32 }, () => row());
  assert.equal(appendRecognizedSection(EMPTY_ARRANGEMENT, mergeRecognitions(rows)).sections[0].bars.length, 32);
  assert.throws(() => mergeRecognitions(rows, previous), /32/);
  assert.deepEqual(previous, before);
});

test("八分与十六分小节混排，换和弦后 × 取新指型，数字保留品位，起音和变调夹与播放一致", () => {
  const fine = row();
  Object.assign(fine.bars[0], {
    grid: 16, notes: [note(1, 12), { ...note(5), marker: "cross", fret: null }, note(15, 2)],
    chordChanges: [{ id: "change", chordName: "G", tick: 5 }],
  });
  const next = appendRecognizedSection(EMPTY_ARRANGEMENT, mergeRecognitions([row(), fine]));
  const events = next.sections[0].bars[1].events;
  assert.deepEqual(events.map(e => e.durationTicks), [30, 66]);
  assert.deepEqual(events[1].notes?.map(n => n.offsetTick), [0, 60]);
  assert.equal(events[1].notes?.[0].fret, events[1].chord!.frets[4]);
  const attacks = buildPlaybackAttacks(buildPlayback(next), next, 2);
  assert.deepEqual(attacks.map(a => a.startTick), [0, 48, 102, 126, 186]);
  assert.equal(attacks[2].midi, 59 + 12 + 2);
});

test("校对中可以独立试听一个小节，不改变确认状态，未确认的其他小节阻止整批加入", () => {
  const doc = mergeRecognitions([row(), row()]);
  doc.bars[0].notesConfirmed = false;
  doc.bars[1].notes[0].fret = null;
  const initial = structuredClone(doc);
  const preview = previewRecognition(doc, doc.bars[0], 113);
  assert.equal(preview.music?.bpm, 113);
  assert.equal(preview.music?.sections[0].bars.length, 1);
  assert.match(previewRecognition(doc, doc.bars[1], 113).issue!, /品位/);
  assert.deepEqual(initial, doc);
  assert.throws(() => appendRecognizedSection(EMPTY_ARRANGEMENT, doc), /核对/);
  doc.bars[0].notesConfirmed = true;
  assert.throws(() => appendRecognizedSection(EMPTY_ARRANGEMENT, doc), /第 2 小节/);
});

test("重叠起音、缺失和弦按法、出界拍点需先处理，空拍不发声", () => {
  const doc = row(), bar = doc.bars[0];
  bar.notes.push(note(0));
  assert.match(previewRecognition(doc, bar, 72).issue!, /重复/);
  bar.notes = [note(16)];
  bar.grid = 16;
  assert.match(previewRecognition(doc, bar, 72).issue!, /拍点/);
  bar.notes = [];
  assert.match(previewRecognition(doc, bar, 72).issue!, /没有/);
  bar.chordName = "Abunknown";
  assert.match(recognitionIssues(doc)[0], /按法/);
});

test("纯数字小节也校验自定义和弦的名称与可弹弦，报错定位到具体小节", () => {
  const doc = mergeRecognitions([row(), row()]);
  const bar = doc.bars[1];
  bar.chord = { name: "自定和弦", frets: Array(6).fill(-1), fingers: Array(6).fill(0) };
  assert.throws(() => appendRecognizedSection(EMPTY_ARRANGEMENT, doc), /第 2 小节.*按法/);
  bar.chord.frets[2] = 0;
  assert.deepEqual(recognitionIssues(doc), []);
  bar.chordChanges = [{ id: "missing", chordName: "  ", chord: { ...bar.chord, name: "  " }, tick: 4 }];
  assert.throws(() => appendRecognizedSection(EMPTY_ARRANGEMENT, doc), /第 2 小节.*换和弦/);
});

test("和弦名按拍点传递，单小节多和弦不拆小节，未读到的和弦留出占位", () => {
  const bar = row().bars[0];
  bar.chordChanges = [{ id: "a", tick: 6, chordName: "G" }, { id: "b", tick: 3, chordName: "Am" }];
  assert.deepEqual(parseProgression(suggestedProgression([bar])), [["C", "Am", "G"]]);
  const blank = { ...bar, chordName: "", chordChanges: [] };
  assert.equal(suggestedProgression([blank]), "");
  assert.throws(() => parseProgression(suggestedProgression([bar, blank])), /第 2 小节/);
});

test("补识别只读取弦线上方的独立短词，跳过标题、弦线和噪点", () => {
  const width = 240, height = 120;
  const gray = new Uint8Array(width * height).fill(255);
  const mark = (x: number, y: number, w: number, h: number) => {
    for (let i = y; i < y + h; i++) gray.fill(40, width * i + x, width * i + x + w);
  };
  mark(8, 0, 20, 9);
  mark(10, 22, 8, 10);
  mark(40, 33, 6, 5);
  mark(122, 24, 1, 1);
  mark(142, 24, 7, 9);
  mark(151, 26, 10, 7);
  const result = headerWords({ width, height, gray, lines: [40, 50, 60, 70, 80, 90], gap: 10,
    boundaries: [4, 120, 232], ink: new Uint8Array(0), glyphs: [] });
  assert.deepEqual(result, [{ x: 10, y: 22, w: 8, h: 10 }, { x: 142, y: 24, w: 19, h: 9 }]);
});
