import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_ARRANGEMENT, arrangementSchema, type Arrangement } from "../lib/arrangement";
import { ARRANGEMENT_FILE_BYTES, readArrangementFile } from "../lib/arrangement-import";

const source: Arrangement = {
  ...EMPTY_ARRANGEMENT, bpm: 84, tone: "nylon", vocalKey: "G",
  sections: [{
    id: "A", label: "主歌", repeat: 2, bars: [{
      id: "one", pageId: "source-page", events: [{
        id: "e", durationTicks: 96, chord: null, notes: [
          { stringIndex: 4, offsetTick: 0, durationTicks: 24, fret: 1, accent: true },
          { stringIndex: 4, offsetTick: 24, durationTicks: 24, fret: 3, technique: "hammer" },
          { stringIndex: 2, offsetTick: 48, durationTicks: 12, fret: 0, technique: "mute" },
        ],
      }],
      vocalNotes: [
        { id: "a", degree: 3, octave: 0, tick: 0, durationTicks: 24 },
        { id: "b", degree: 2, octave: 0, tick: 24, durationTicks: 24 },
      ],
      lyrics: [{ text: "风", tick: 0, verse: 0, vocalNoteId: "a", endVocalNoteId: "b" }],
    }, {
      id: "two", pageId: "another-page", events: [{ id: "f", durationTicks: 96, chord: null }],
    }],
  }],
};
const exported = {
  format: "xianjian-arrangement", scoreTitle: "午后练习曲", capo: 2, arrangement: source,
};
const file = (data: unknown) => new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });

test("读取写谱导出的 JSON，保留音色、技巧、歌词和唱音关联，移除所有原谱页引用", async () => {
  const input = file(exported);
  const parsed = await readArrangementFile(input);
  const expected = structuredClone(exported.arrangement);
  for (const bar of expected.sections[0].bars) delete bar.pageId;
  assert.deepEqual(parsed, {
    scoreTitle: "午后练习曲", capo: 2, arrangement: expected, removedPageLinks: 2,
  });
  assert.ok(arrangementSchema.safeParse(parsed.arrangement).success);
  parsed.arrangement.sections[0].label = "其他";
  const again = await readArrangementFile(input);
  assert.deepEqual(again.arrangement, expected);
});

test("兼容带 BOM 的 UTF-8 文件和旧版编排时值", async () => {
  const arrangement = {
    ...EMPTY_ARRANGEMENT, version: 1,
    sections: [{ id: "s", label: "旧谱", repeat: 1, bars: [{ id: "bar", events: [{
      id: "event", durationTicks: 8, chord: null, notes: [{ stringIndex: 0, fret: 3, offsetTick: 2 }],
    }] }] }],
  };
  const result = await readArrangementFile(new Blob(["\uFEFF", file({ ...exported, arrangement })]));
  const event = result.arrangement.sections[0].bars[0].events[0];
  assert.equal(result.arrangement.version, 2);
  assert.equal(event.durationTicks, 96);
  assert.equal(event.notes![0].offsetTick, 24);
  assert.equal(result.removedPageLinks, 0);
});

test("空文件、超出 8 MB、损坏编码和不完整 JSON 均不可导入，读取前先检查大小", async () => {
  await assert.rejects(readArrangementFile(new Blob()), /空的/);
  const large = new Blob([new Uint8Array(ARRANGEMENT_FILE_BYTES + 1)]);
  large.arrayBuffer = () => assert.fail("超大文件不应读取");
  await assert.rejects(readArrangementFile(large), /8 MB/);
  await assert.rejects(readArrangementFile(new Blob([new Uint8Array([0xff, 0xfe])])), /UTF-8/);
  await assert.rejects(readArrangementFile(new Blob(["{"])), /JSON/);
});

test("仅接收严格的编排导出格式，拒绝备份、无效 Capo 与额外曲谱属性", async () => {
  for (const input of [
    source, null, { ...exported, format: "xianjian-backup" },
    { ...exported, scoreTitle: " " }, { ...exported, scoreTitle: "a".repeat(101) },
    { ...exported, capo: -1 }, { ...exported, capo: 13 }, { ...exported, capo: "0" },
    { ...exported, note: "不属于编排" }, { ...exported, pages: [] },
    { ...exported, arrangement: { ...source, annotation: {} } },
    { ...exported, arrangement: { ...source, version: 3 } },
    { ...exported, arrangement: EMPTY_ARRANGEMENT },
  ]) await assert.rejects(readArrangementFile(file(input)));
});

test("时值不完整、重复标识、悬空歌词与非法技巧不会被静默修复", async () => {
  for (const change of [
    (a: Arrangement) => { a.sections[0].bars[0].events[0].durationTicks = 95; },
    (a: Arrangement) => { a.sections[0].bars[0].id = "two"; },
    (a: Arrangement) => { a.sections[0].bars[0].lyrics![0].endVocalNoteId = "missing"; },
    (a: Arrangement) => { a.sections[0].bars[0].events[0].notes![1].technique = "pull"; },
  ]) {
    const arrangement = structuredClone(source);
    change(arrangement);
    await assert.rejects(readArrangementFile(file({ ...exported, arrangement })));
  }
});
