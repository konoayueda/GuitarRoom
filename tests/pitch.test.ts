import assert from "node:assert/strict";
import { test } from "node:test";
import { TUNING } from "../lib/chords";
import { detectPitch, midiHz, noteName, tuningReading } from "../lib/pitch";

// Deterministic, decaying guitar-like harmonics with a DC bias and noise.
function pluck(hz: number, rate: number, parts = [1, 0.52, 0.32, 0.12], noise = 0.02) {
  let seed = 97;
  return Float32Array.from({ length: Math.round(rate * 0.085) }, (_, i) => {
    seed = (seed * 16807) % 2147483647;
    const t = i / rate;
    const wave = parts.reduce((sum, part, j) =>
      sum + part * Math.sin(2 * Math.PI * (j + 1) * hz * t + 0.4 * j), 0);
    return 0.03 + 0.2 * (Math.exp(-5 * t) * wave + noise * (seed / 2147483647 - 0.5));
  });
}

function check(samples: Float32Array, rate: number, hz: number, tolerance = 2) {
  const result = detectPitch(samples, rate);
  assert.ok(result, `unrecognized ${hz} Hz at ${rate} Hz`);
  assert.ok(result.confidence >= 0.75 && result.confidence <= 1);
  const cents = 1200 * Math.log2(result.hz / hz);
  assert.ok(Math.abs(cents) <= tolerance, `${hz} Hz at ${rate} Hz, error ${cents} cents`);
  return result.hz;
}

test("标准六弦与基准音换算，音名使用实际八度", () => {
  assert.equal(midiHz(69), 440);
  assert.equal(midiHz(45, 432), 108);
  assert.deepEqual(TUNING.map(noteName), ["E2", "A2", "D3", "G3", "B3", "E4"]);
  assert.equal(noteName(60), "C4");
  assert.equal(noteName(61), "C♯4");
  assert.equal(tuningReading(108, 5, 432).cents, 0);
  assert.equal(tuningReading(108, undefined, 432).targetHz, 108);
});

test("自动选弦按音分距离，锁弦显示真实的正负偏差且不折叠八度", () => {
  // Between the geometric and arithmetic means, A2 is nearer in cents.
  assert.equal(tuningReading(95.6).string, 5);
  const high = tuningReading(midiHz(64), 6);
  assert.equal(high.string, 6);
  assert.equal(high.note, "E2");
  assert.equal(high.nearest, "E4");
  assert.equal(high.cents, 2400);
  assert.equal(tuningReading(midiHz(40), 1).cents, -2400);
  assert.throws(() => tuningReading(0), RangeError);
  assert.throws(() => tuningReading(440, 7), RangeError);
  assert.throws(() => tuningReading(440, 1, NaN), RangeError);
});

test("六根弦的轻微偏高和偏低在多种采样率下可辨别，不改动输入", () => {
  for (const rate of [16000, 44100, 48000, 96000]) {
    for (const [index, midi] of TUNING.entries()) {
      for (const cents of [-13, 0, 7]) {
        const expected = midiHz(midi + cents / 100);
        const samples = pluck(expected, rate);
        const copy = samples.slice();
        const detected = check(samples, rate, expected);
        const reading = tuningReading(detected);
        assert.equal(reading.string, 6 - index);
        assert.equal(reading.midi, midi);
        assert.ok(Math.abs(reading.cents - cents) < 2);
        assert.deepEqual(samples, copy);
      }
    }
  }
});

test("高把位、强二次泛音和缺失基频仍能还原周期", () => {
  for (const rate of [44100, 48000]) {
    for (const hz of [65, ...TUNING.map(m => midiHz(m)), 587.33, 1046.5, 1281, midiHz(88), 1350]) {
      check(pluck(hz, rate, [0.2, 1, 0.13, 0.3]), rate, hz);
      check(pluck(hz, rate, [0.8, 0.6, 0.5, 0.9, 0.6, 0.6, 0.8]), rate, hz);
      check(pluck(hz, rate, [1], 0), rate, hz, 0.5);
    }
    check(pluck(110, rate, [0, 0.9, 0.6, 0.4]), rate, 110);
  }
});

test("从静音进入低音弦，保留起音后的稳定周期", () => {
  const rate = 48000, hz = midiHz(40);
  const samples = new Float32Array(4096);
  const part = pluck(hz, rate).subarray(0, 2400);
  samples.set(part, samples.length - part.length);
  check(samples, rate, hz, 4);
});

test("静音、底噪、低电平、异常帧、工频和过高的纯音不产生音名", () => {
  const rate = 48000;
  for (const samples of [
    new Float32Array(4096), new Float32Array(4096).fill(0.04),
    pluck(110, rate, [], 0.75), pluck(110, rate, [0.0005], 0),
    pluck(440, rate).subarray(0, 80), new Float32Array(4096).fill(NaN),
    ...[50, 60, 2000, 3300].map(hz => pluck(hz, rate, [1], 0)),
  ]) assert.equal(detectPitch(samples, rate), null);
  assert.equal(detectPitch(pluck(330, rate), 0), null);
  assert.equal(detectPitch(pluck(330, rate), NaN), null);
});
