import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { listBars, sampleArrangement } from "../lib/arrangement";
import { DEMOS } from "../lib/models";
import {
  clearPractice, practiceExample, readPracticePosition, rememberPractice,
} from "../lib/practice-position";
import { storageFixture } from "./storage-fixture";
import { matchingSegment, segmentProblem, type PracticeSegment } from "../lib/practice-segments";

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: storageFixture(),
  });
});

test("跟练按小节 ID 恢复选段与临时倍速，原速不变，失效的选段不跳转", () => {
  const arrangement = sampleArrangement(1, "page");
  const score = { ...DEMOS[1], arrangement };
  const bars = listBars(arrangement);
  const from = bars[1].bar.id, to = bars[2].bar.id;
  rememberPractice(score, { mode: "read", from, to, part: "guitar", loop: true, rate: 0.75 });
  const position = readPracticePosition(score);
  assert.equal(position?.label, "跟练 · 第 2–3 小节 · 54 BPM");
  assert.equal(position?.part, "guitar");
  assert.equal(position?.loop, true);
  assert.equal(arrangement.bpm, 72);
  arrangement.sections[0].bars.shift();
  assert.match(readPracticePosition(score)!.label, /第 1–2 小节/);
  arrangement.sections[0].bars.shift();
  assert.equal(readPracticePosition(score), undefined);
});

test("未保存示范编排重开仍能接着练，写入正式编排后不复用示范选段", () => {
  const score = DEMOS[2];
  const sample = practiceExample(2, score.pages[0].id);
  const id = listBars(sample)[4].bar.id;
  rememberPractice(score, { mode: "read", example: true, from: id, to: id });
  assert.equal(readPracticePosition(score)?.label, "跟练 · 第 5 小节 · 72 BPM");
  assert.equal(score.arrangement, undefined);
  assert.equal(readPracticePosition({ ...score, arrangement: sample }), undefined);
});

test("演奏位置按原页恢复，重排后显示新页码，重建、删页和清除记录后失效", () => {
  const score = { ...DEMOS[0], createdAt: 42, pages: DEMOS.flatMap(s => s.pages) };
  rememberPractice(score, { mode: "score", pageId: score.pages[2].id, performance: true });
  assert.match(readPracticePosition(score)!.label, /演奏阅读 · 第 3 页/);
  score.pages.reverse();
  assert.match(readPracticePosition(score)!.label, /第 1 页/);
  assert.equal(readPracticePosition({ ...score, createdAt: 43 }), undefined);
  assert.equal(readPracticePosition({ ...score, pages: score.pages.slice(1) }), undefined);
  clearPractice(score.id);
  assert.equal(readPracticePosition(score), undefined);
});

test("命名原谱段按页 ID 跨页恢复，不能套用在倒序或旋转过的谱页", () => {
  const pages = DEMOS.map(s => ({ ...s.pages[0] }));
  const item: PracticeSegment = {
    mode: "score", id: "p", name: "过门",
    a: {pageId: pages[0].id, rotation: 0, fraction: 0.86},
    b: {pageId: pages[2].id, rotation: 0, fraction: 0.11},
    speed: 35, delay: "5", zoom: "125", loop: true,
  };
  const score = { ...DEMOS[0], pages, practiceSegments: [item] };
  rememberPractice(score, { mode:"score", performance:true, segmentId:item.id });
  assert.equal(readPracticePosition(score)?.original?.zoom, "125");
  assert.equal(readPracticePosition(score)?.original?.delay, "5");
  assert.match(readPracticePosition(score)!.label, /过门 · 第 1 页 86% → 第 3 页 11% · 35 px\/s/);
  pages[0].rotation = 90;
  assert.match(segmentProblem(score, item)!, /旋转/);
  assert.equal(readPracticePosition(score), undefined);
  pages[0].rotation = 0;
  pages.reverse();
  assert.equal(readPracticePosition(score), undefined);
  pages.pop();
  assert.match(segmentProblem(score, item)!, /不存在/);
});

test("同一位置保存为两段时按所选名称继续，重命名跟随，删除不复活", () => {
  const arrangement = sampleArrangement(0, "page");
  const bars = listBars(arrangement);
  const segment: PracticeSegment = {
    mode: "read", example: false, name: "主歌", id: "verse",
    from: bars[0].bar.id, to: bars[1].bar.id, rate: 0.5,
    part: "vocal", countIn: 2, loop: true,
  };
  const second = { ...segment, name: "副歌", id: "chorus" };
  const score = { ...DEMOS[0], arrangement, practiceSegments: [segment, second] };
  assert.equal(matchingSegment(score, segment, second.id)?.id, second.id);
  assert.equal(matchingSegment(score, { ...segment, countIn: 1 }), undefined);
  rememberPractice(score, {mode: "read", segmentId: second.id});
  second.name = "副歌慢练";
  const saved = readPracticePosition(score);
  assert.equal(saved?.label, "副歌慢练 · 第 1–2 小节 · 36 BPM");
  assert.equal(saved?.countIn, 2);
  assert.equal(saved?.part, "vocal");
  score.practiceSegments.pop();
  assert.equal(readPracticePosition(score), undefined);
});

test("未命名 A/B 段可继续，损坏的锚点不会导致跳转", () => {
  const score = DEMOS[1];
  const a = {pageId:score.pages[0].id, rotation:0, fraction:0.25};
  const span = {mode:"score" as const, a, b:{ ...a, fraction:0.85 }, speed:20, zoom:"100", delay:"0", loop:true};
  rememberPractice(score, {mode:"score", performance:true, original:span});
  assert.deepEqual(readPracticePosition(score)?.original, span);
  for (const fraction of [-1, 0.25, 1.2, NaN]) {
    rememberPractice(score, {mode:"score", performance:true, original:{...span, b:{ ...a, fraction }}});
    assert.equal(readPracticePosition(score), undefined);
  }
});
