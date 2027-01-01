import assert from "node:assert/strict";
import { test } from "node:test";
import { analyseTabGeometry, type RecognitionRect } from "../lib/recognition";
import { detectTabLines } from "../lib/tab-lines";

function page(width = 800, height = 600, paper = 255) {
  const data = new Uint8ClampedArray(4 * width * height);
  function box(x: number, y: number, w: number, h: number, grey = 0, alpha = 255) {
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) {
        const offset = 4 * (j * width + i);
        data[offset] = data[offset + 1] = data[offset + 2] = grey;
        data[offset + 3] = alpha;
      }
    }
  }
  box(0, 0, width, height, paper);
  function lines(y: number, gap: number, x = 50, w = 700, n = 6, thickness = 1) {
    for (let i = 0; i < n; i++) box(x, y + i * gap, w, thickness);
  }
  return { image: { width, height, data } as ImageData, box, lines };
}

function crop(image: ImageData, rect: RecognitionRect): ImageData {
  const x = Math.round(rect.x * image.width);
  const y = Math.round(rect.y * image.height);
  const width = Math.round(rect.w * image.width);
  const height = Math.round(rect.h * image.height);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * image.width + x) * 4;
    data.set(image.data.subarray(start, start + width * 4), row * width * 4);
  }
  return { data, width, height } as ImageData;
}

test("整页定位保留和弦与完整边界，不同缩进和线距的每行都能直接交给片段识别", () => {
  const { image, lines, box } = page();
  const systems = [
    { x: 50, y: 80, w: 700, gap: 12 },
    { x: 163, y: 267, w: 527, gap: 8 },
    { x: 50, y: 420, w: 270, gap: 10 },
  ];
  for (const { x, y, w, gap } of systems) {
    lines(y, gap, x, w);
    box(x + 15, y - 2 * gap, 8, 8);
    for (const offset of [0, 120, w - 1]) box(x + offset, y, 1, 5 * gap + 1);
    for (const [dx, string] of [[40, 0], [75, 1], [175, 5], [208, 4]]) {
      box(x + dx - 1, y + gap * string, 6, 1, 255);
      box(x + dx, y + gap * string - 5, 2, 8);
    }
  }
  const rects = detectTabLines(image);
  assert.equal(rects.length, systems.length);
  rects.forEach((rect, i) => {
    const { x, y, w, gap } = systems[i];
    assert.ok(rect.x * image.width < x && (rect.x + rect.w) * image.width > x + w);
    assert.ok(rect.y * image.height <= y - 2.7 * gap);
    const result = analyseTabGeometry(crop(image, rect));
    assert.equal(result.gap, gap);
    assert.equal(result.boundaries.length, 3);
    assert.equal(result.boundaries[2] - result.boundaries[0], w - 1);
    assert.deepEqual(result.glyphs.map(g => g.stringIndex), [0, 1, 4, 5]);
  });
});

test("抗锯齿、断线和扫描斑点不会产生重复行，透明边距不算墨迹", () => {
  const { image, lines, box } = page(800, 600, 215);
  box(0, 0, 800, 55, 0, 0);
  for (let i = 0; i < 6; i++) {
    const y = 100 + Math.round(i * 9.5);
    box(53, y, 700, 2, 158, 210);
    for (let x = 64 + 5 * i; x < 720; x += 28) box(x, y, 8, 2, 215);
  }
  lines(300, 12, 50, 700, 6, 3);
  for (let i = 0; i < 1800; i++) box(i * 97 % 798, i * 23 % 598, 2, 2, 95);
  const rects = detectTabLines(image);
  assert.equal(rects.length, 2);
  assert.ok(rects[0].y < 100 / 600);
  assert.ok(rects[1].y > 200 / 600);
});

test("五线谱、和弦图、连续方格及文本噪声不冒充六线谱", () => {
  const { image, lines, box } = page();
  assert.deepEqual(detectTabLines(image), []);
  lines(45, 12, 50, 700, 5);
  lines(145, 10, 40, 60);
  for (let x = 40; x < 740; x += 100) lines(230, 10, x, 60);
  lines(330, 9, 50, 700, 14);
  for (let y = 510; y < 570; y += 10)
    for (let x = 42; x < 720; x += 12) box(x, y, 7, 6);
  assert.deepEqual(detectTabLines(image), []);
});

test("相邻行按谱序切开，页边裁剪坐标不越界，低分辨率预览仍可选行", () => {
  const { image, lines } = page(560, 144);
  lines(0, 10, 0, 560);
  lines(76, 8, 0, 560);
  lines(128, 3, 0, 560);
  const rects = detectTabLines(image);
  assert.equal(rects.length, 3);
  for (const [i, row] of rects.entries()) {
    assert.equal(row.x, 0);
    assert.equal(row.w, 1);
    assert.ok(row.y >= 0 && row.h > 0 && row.y + row.h <= 1);
    if (i) assert.ok(rects[i - 1].y + rects[i - 1].h <= row.y);
  }
  assert.equal(rects[0].y, 0);
  assert.equal(rects[2].y + rects[2].h, 1);
});

test("局部缺线或不等距时仅跳过不完整谱行", () => {
  const { image, lines, box } = page();
  lines(100, 12);
  box(280, 136, 470, 1, 255);
  lines(230, 12, 50, 700, 5);
  box(50, 308, 700, 1);
  lines(450, 8);
  const rows = detectTabLines(image);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].y > 0.6);
});
