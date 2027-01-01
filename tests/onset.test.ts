import assert from "node:assert/strict";
import { test } from "node:test";
import { createOnsetDetector } from "../lib/onset";

const wave = (hz: number, t: number) => Math.sin(2 * Math.PI * hz * t);
function pluck(t: number, hz: number) {
  if (t < 0) return 0;
  return 0.12 * Math.min(1, t / 0.004) * Math.exp(-t * 6) *
    (wave(hz, t) + 0.5 * wave(2 * hz, t) + 0.12 * wave(6 * hz, t));
}
function sample(fn: (t: number) => number, sampleRate = 48000) {
  const signal = Float32Array.from({ length: sampleRate }, (_, i) => fn(i / sampleRate));
  const detect = createOnsetDetector(sampleRate);
  const size = sampleRate >= 80000 ? 8192 : 4096;
  const hits: number[] = [];
  const gaps = [0.029, 0.062, 0.031, 0.012, 0.037];
  for (let index = 0, end = size; end <= signal.length; index++) {
    const frame = signal.subarray(end - size, end);
    const time = 125 + end / sampleRate;
    const onset = detect(frame, time);
    if (onset !== undefined) hits.push(onset - 125);
    assert.equal(detect(frame, time), undefined);
    end += Math.round(sampleRate * gaps[index % gaps.length]);
  }
  return hits;
}

function check(hits: number[], expected: number[]) {
  assert.equal(hits.length, expected.length, JSON.stringify(hits));
  hits.forEach((t, i) => assert.ok(Math.abs(t - expected[i]) < 0.009, t + " vs " + expected[i]));
}

test("相邻分析窗重叠、重复轮询或轮询不均匀时，每个拨弦按音频时间只报一次", () => {
  const times = [0.127, 0.275, 0.45, 0.62, 0.8];
  for (const rate of [44100, 48000, 96000]) {
    const hits = sample(t => times.reduce((sum, at, i) =>
      sum + pluck(t - at, [82.4, 110, 196, 245, 330][i]), 0), rate);
    check(hits, times);
  }
});

test("低音到高音持续单音、颤音和自然衰减均不重复触发", () => {
  for (const hz of [65, 82.41, 110, 146.83, 196, 246.94, 329.63, 1320]) {
    check(sample(t => t < 0.1 ? 0 : 0.12 * wave(hz, t + 0.0001 * wave(5, t))), [0.1]);
    check(sample(t => pluck(t - 0.09, hz)), [0.09]);
    check(sample(t => t < 0.104 || t >= 0.542 ? 0 : 0.2 * wave(hz, t)), [0.104]);
  }
});

test("合并扫弦的分散起音，保留相邻扫弦、短促切音和同弦连拨", () => {
  const strum = (time: number) => [82, 123, 165, 196, 247, 330]
    .reduce((sum, hz, i) => sum + pluck(time - i * 0.01, hz), 0);
  check(sample(t => strum(t - 0.1) + strum(t - 0.6)), [0.1, 0.6]);
  check(sample(t => Math.abs(t - 0.45) < 0.008 ? wave(3045, t) * 0.1 : 0), [0.442]);
  check(sample(t => t < 0.1 || t > 0.9 ? 0 : pluck((t - 0.1) % 0.125, 110)),
    [0.1, 0.225, 0.35, 0.475, 0.6, 0.725, 0.85]);
});

test("忽略静音、直流偏置与渐变底噪，底噪上拨弦仍可识别", () => {
  let seed = 0;
  const room = (t: number) => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return 0.06 + (seed / 2 ** 32 - 0.5) * (0.003 + t * 0.019);
  };
  check(sample(() => 0), []);
  check(sample(() => 0.2), []);
  check(sample(room), []);
  check(sample(t => room(t) + pluck(t - 0.5, 146.8)), [0.5]);
});
