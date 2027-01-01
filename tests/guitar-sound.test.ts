import assert from "node:assert/strict";
import { test } from "node:test";
import { startArrangementAudio } from "../components/arrangement-player";
import { buildPlayback, EMPTY_ARRANGEMENT, makeEvent, type Arrangement } from "../lib/arrangement";
import { audioContext, previewGuitarTone } from "../lib/audio";
import { scheduleGuitarString } from "../lib/guitar-sound";
import { detectPitch, midiHz } from "../lib/pitch";

class Param {
  value = 0;
  points: [string, number, number][] = [];
  setValueAtTime(v: number, t: number) { this.points.push(["set", v, t]); }
  linearRampToValueAtTime(v: number, t: number) { this.points.push(["linear", v, t]); }
  exponentialRampToValueAtTime(v: number, t: number) { this.points.push(["exp", v, t]); }
}
class Source extends EventTarget {
  playbackRate = new Param();
  gain?: Param;
  buffer!: AudioBuffer;
  at = 0;
  until?: number;
  connect(dest: { gain?: Param }) { this.gain = dest.gain; }
  disconnect() {}
  start(t: number) { this.at = t; }
  stop(t?: number) { this.until = t; }
}
class Context {
  sampleRate = 48000;
  currentTime = 10;
  destination = {};
  sources: Source[] = [];
  resume() { return Promise.resolve(); }
  createBuffer(_: number, length: number) {
    const data = new Float32Array(length);
    return { length, getChannelData: () => data };
  }
  createBufferSource() {
    const source = new Source();
    this.sources.push(source);
    return source;
  }
  createGain() { return { gain: new Param(), connect() {}, disconnect() {} }; }
}
const context = () => new Context() as unknown as BaseAudioContext;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, `${a} ≠ ${b}`);

test("三种弦音共享相同基准音高，清音尾音长于尼龙，缺省为钢弦", () => {
  const ctx = context();
  const energy = (["steel", "nylon", "clean"] as const).map(tone => {
    const source = scheduleGuitarString(ctx, 57, 10, 0.26, 11, tone);
    const samples = source.buffer!.getChannelData(0);
    const pitch = detectPitch(samples.subarray(4000, 8096), ctx.sampleRate);
    assert.ok(pitch && Math.abs(pitch.hz * source.playbackRate.value - midiHz(57)) < 0.25);
    if (tone === "steel") {
      assert.equal(scheduleGuitarString(ctx, 57, 12, 0.39, 13).buffer, source.buffer);
    }
    return samples.subarray(30000, 34000).reduce((sum, sample) => sum + sample * sample, 0);
  });
  assert.ok(energy[2] > energy[1] * 2);
});

test("自然泛音直接使用编排给出的实音，独立缓存且高音也逐渐衰减", () => {
  const ctx = context();
  for (const tone of ["steel", "nylon", "clean"] as const) {
    for (const midi of [40 + 12, 40 + 19, 40 + 24, 64 + 24]) {
      const ordinary = scheduleGuitarString(ctx, midi, 10, 0.26, 11, tone);
      const source = scheduleGuitarString(ctx, midi, 10, 0.26, 11, tone, { technique: "harmonic" });
      assert.notEqual(source.buffer, ordinary.buffer);
      const samples = source.buffer!.getChannelData(0);
      const energy = (start: number) => samples.subarray(start, start + 4096)
        .reduce((sum, value) => sum + value * value, 0);
      const pitch = detectPitch(samples.subarray(4000, 8096), ctx.sampleRate);
      assert.ok(pitch && Math.abs(pitch.hz * source.playbackRate.value - midiHz(midi)) < 0.25);
      const decay = energy(42400) / energy(4000);
      assert.ok(decay > 0.09 && decay < 0.25);
    }
  }
});

test("击弦与勾弦保留目标音高，音头弱于拨弦，闷音提前衰减且不越过短音", () => {
  const ctx = context();
  const [normal, hammer, pull, palm] = ([undefined, "hammer", "pull", "palm"] as const)
    .map(technique => scheduleGuitarString(ctx, 60, 10, 0.26, 11, "nylon", { technique }) as unknown as Source);
  for (const note of [hammer, pull]) {
    assert.equal(note.playbackRate.value, normal.playbackRate.value);
    assert.ok(note.gain!.value > 0 && note.gain!.value < normal.gain!.value);
    assert.ok(note.gain!.points[1][2] > normal.gain!.points[1][2]);
    assert.deepEqual(note.gain!.points.at(-1), ["linear", 0, 11]);
  }
  assert.equal(palm.gain!.points[2][0], "exp");
  near(palm.until!, 10.15);
  const short = scheduleGuitarString(ctx, 60, 10, 0.26, 10.03, "steel", { technique: "palm" });
  near((short as unknown as Source).until!, 10.04);
});

test("升降滑音以同弦前音起始，在目标音时值内完成，选段开头可重新拨弦", () => {
  const ctx = context();
  for (const fromMidi of [48, 72]) {
    for (const duration of [0.02, 0.75]) {
      const slide = scheduleGuitarString(ctx, 60, 10, 0.26, 10 + duration, "steel", { technique: "slide", fromMidi });
      const rate = (slide as unknown as Source).playbackRate;
      const [start, end] = rate.points;
      assert.equal(start[2], 10);
      near(start[1] / rate.value, fromMidi < 60 ? 0.5 : 2);
      assert.equal(end[0], "exp");
      assert.equal(end[1], rate.value);
      assert.ok(end[2] > start[2] && end[2] < 10 + duration);
    }
  }
  const plain = scheduleGuitarString(ctx, 60, 10, 0.26, 10.2);
  assert.deepEqual((plain as unknown as Source).playbackRate.points, []);
});

test("反复使用短音采样，长延音的单次内存开销有上限", () => {
  const ctx = context();
  const first = scheduleGuitarString(ctx, 48, 10, 0.26, 10.4);
  const again = scheduleGuitarString(ctx, 48, 10.4, 0.39, 11.5);
  assert.equal(first.buffer, again.buffer);
  assert.notEqual(first, again);
  const tied = scheduleGuitarString(ctx, 48, 12, 0.26, 180);
  assert.ok(tied.buffer!.length <= 8 * ctx.sampleRate);
});

test("播放读取编排音色、重音和切音，切音只生成一路短噪声，试听可立即取消", async t => {
  const replace = (key: string, value: unknown) => {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, key, prior);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
  replace("AudioContext", Context);
  replace("requestAnimationFrame", () => 1);
  replace("cancelAnimationFrame", () => {});
  const ctx = audioContext() as unknown as Context;
  const play = (mute: boolean) => {
    const music: Arrangement = {
      ...EMPTY_ARRANGEMENT, tone: "clean", bpm: 120,
      sections: [{ id: "s", label: "A", repeat: 1, bars: [{
        id: "b", events: [{
          ...makeEvent(null, 96),
          notes: [{ offsetTick: 0, stringIndex: 1, fret: 3, durationTicks: 24,
            accent: true, technique: mute ? "mute" : undefined }],
        }],
      }] }],
    };
    const stop = startArrangementAudio(buildPlayback(music), music, 0, false, () => {}, () => {});
    const sound = ctx.sources.at(-1)!;
    stop();
    return sound;
  };
  const accent = play(false);
  near(accent.at, 10.07);
  assert.equal(accent.gain!.value, 0.39);
  const mute = play(true);
  assert.equal(ctx.sources.length, 2);
  assert.equal(mute.gain, undefined);
  assert.equal(mute.buffer.length, Math.ceil(0.055 * ctx.sampleRate));
  const clean = scheduleGuitarString(audioContext(), 48, 10, 0.26, 11, "clean");
  assert.equal(accent.buffer, clean.buffer);

  ctx.sources.length = 0;
  let ended = 0;
  previewGuitarTone("clean", () => ended++)();
  await Promise.resolve();
  assert.equal(ctx.sources.length, 0);
  const stop = previewGuitarTone("nylon", () => ended++);
  await Promise.resolve();
  assert.equal(ctx.sources.length, 5);
  stop();
  assert.ok(ctx.sources.every(s => s.until === undefined));
  ctx.sources.at(-1)!.dispatchEvent(new Event("ended"));
  assert.equal(ended, 0);
  previewGuitarTone("clean", () => ended++);
  await Promise.resolve();
  ctx.sources.at(-1)!.dispatchEvent(new Event("ended"));
  assert.equal(ended, 1);
});
