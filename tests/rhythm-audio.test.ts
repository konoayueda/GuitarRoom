import assert from "node:assert/strict";
import { test } from "node:test";
import { startArrangementAudio, type PlaybackPosition } from "../components/arrangement-player";
import {
  barTicks, buildPlayback, EMPTY_ARRANGEMENT, makeEvent, type Arrangement,
} from "../lib/arrangement";
import { rhythmPercussion } from "../lib/rhythm-audio";
import type { TrainingRhythm, TrainingStats } from "../lib/training-tempo";

const rhythm: TrainingRhythm = { click: true, backing: true, accents: [0], muted: [24] };

function score(meter: Arrangement["meter"], rest = false): Arrangement {
  const size = barTicks(meter);
  const strum = () => ({
    ...makeEvent(null, size / 2),
    stroke: "down" as const,
    notes: [1, 2].map(stringIndex => ({
      stringIndex, offsetTick: 0, fret: 2, durationTicks: size / 2,
    })),
  });
  return {
    ...EMPTY_ARRANGEMENT, meter, bpm: 120,
    sections: [{ id: "s", label: "A", repeat: 1, bars: [{
      id: "bar", events: rest ? [makeEvent(null, size)] : [strum(), strum()],
    }] }],
  };
}

test("节拍按拍号分组，6/8 第四拍次强，切音去重且不能越过循环边界", () => {
  const clicks = (meter: Arrangement["meter"]) =>
    rhythmPercussion(score(meter), barTicks(meter), { ...rhythm, backing: false })
      .map(cue => cue.sound === "click" && [cue.startTick, cue.accent]);
  assert.deepEqual(clicks("4/4"), [[0, "strong"], [24, "light"], [48, "light"], [72, "light"]]);
  assert.deepEqual(clicks("3/4"), [[0, "strong"], [24, "light"], [48, "light"]]);
  assert.deepEqual(clicks("6/8"), [
    [0, "strong"], [12, "light"], [24, "light"], [36, "secondary"], [48, "light"], [60, "light"],
  ]);
  assert.deepEqual(rhythmPercussion(score("4/4"), 96, {
    ...rhythm, click: false, muted: [0, 12, 12, 95, 96, -1, 1.5, NaN, Infinity],
  }), [0, 12, 95].map(startTick => ({ sound: "muted", startTick })));
});

test("真实排程支持节拍独奏、切音空谱、重音扫弦、跨遍提速与即时停止", t => {
  let now = 0, schedule: () => void, paint: () => void;
  const sounds: {
    at: number; end: number; frequency: number; volume: number; cancelled: boolean;
    samples?: Float32Array;
  }[] = [];
  const closeTo = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
  function source() {
    const sound = { at: 0, end: 0, frequency: 0, volume: 0, cancelled: false, samples: undefined as Float32Array | undefined };
    return {
      frequency: { value: 0 }, playbackRate: { value: 1 },
      buffer: undefined as { samples: Float32Array } | undefined,
      connect(dest: { gain?: { value: number } }) { sound.volume = dest.gain?.value ?? 1; },
      disconnect() {}, addEventListener() {},
      start(at: number) {
        sound.at = at;
        sound.frequency = this.frequency.value;
        sound.samples = this.buffer?.samples;
        sounds.push(sound);
      },
      stop(at?: number) {
        if (at === undefined) sound.cancelled = true;
        else sound.end = at;
      },
    };
  }
  class Context extends EventTarget {
    get currentTime() { return now; }
    sampleRate = 8000;
    destination = {};
    createBuffer(_: number, size: number) {
      const samples = new Float32Array(size);
      return { samples, getChannelData: () => samples };
    }
    createBufferSource() { return source(); }
    createOscillator() { return source(); }
    createGain() {
      return {
        connect() {}, disconnect() {},
        gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
      };
    }
  }
  const replace = (key: string, value: unknown) => {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, key, prior);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
  replace("AudioContext", Context);
  replace("setInterval", (fn: () => void) => { schedule = fn; return 1; });
  replace("clearInterval", () => {});
  replace("requestAnimationFrame", (fn: () => void) => { paint = fn; return 1; });
  replace("cancelAnimationFrame", () => {});
  const positions: PlaybackPosition[] = [], results: TrainingStats[] = [];
  const play = (music: Arrangement, settings: TrainingRhythm, warmup = false) =>
    startArrangementAudio(buildPlayback(music), music, 0, true,
      p => positions.push(p), () => {}, "both", warmup ? 1 : 0, undefined, {
        rhythm: settings, onFinish: stats => results.push(stats),
        tempo: warmup ? { startBpm: 60, targetBpm: 80, stepBpm: 20, everyLoops: 1 } : undefined,
      });
  const advance = (at: number) => {
    now = at - 0.04;
    schedule();
    now = at;
    paint();
  };

  const clickOnly = play(score("6/8"), { ...rhythm, backing: false }, true);
  const first = 3.07;
  for (let beat = 0; beat < 6; beat++) advance(first + beat * 0.5);
  for (let beat = 0; beat < 6; beat++) advance(first + 3 + beat * 0.375);
  const frequencies = [1200, 760, 760, 980, 760, 760];
  assert.deepEqual(sounds.map(s => s.frequency), [...frequencies, ...frequencies, ...frequencies]);
  sounds.forEach((s, i) => closeTo(s.at, i < 12 ? 0.07 + i * 0.5 : first + 3 + (i - 12) * 0.375));
  assert.equal(positions.at(-1)?.tickInBar, 60);
  clickOnly();
  assert.deepEqual(results, [{ elapsedMs: 4875, completedLoops: 1, completedBpm: 60, bpm: 80 }]);
  assert.ok(sounds.every(s => s.cancelled));

  now = 10;
  sounds.length = 0;
  const mutedOnly = play(score("4/4", true), { ...rhythm, click: false, muted: [24, 95] });
  advance(10.57);
  advance(10.07 + 95 / 48);
  assert.equal(sounds.length, 2);
  closeTo(sounds[0].at, 10.57);
  closeTo(sounds[0].end, 10.625);
  closeTo(sounds[1].end, 12.07);
  assert.ok(sounds[0].samples?.some(sample => sample !== 0));
  assert.equal(sounds[0].samples?.length, 440);
  mutedOnly();
  assert.ok(sounds.every(s => s.cancelled));

  now = 20;
  sounds.length = 0;
  const mixed = play(score("4/4"), rhythm);
  advance(20.57);
  advance(21.07);
  const strings = sounds.filter(s => (s.samples?.length ?? 0) >= 16000);
  assert.deepEqual(strings.map(s => s.volume), [0.39, 0.39, 0.26, 0.26]);
  closeTo(strings[0].at, 20.07);
  closeTo(strings[1].at, 20.086);
  // pluck releases at the mute, then disposes of the source 10 ms later.
  closeTo(strings[0].end, 20.58);
  closeTo(strings[1].end, 20.58);
  closeTo(strings[2].end, 22.08);
  assert.equal(sounds.filter(s => Math.abs(s.at - 20.57) < 1e-9).length, 2);
  mixed();
  assert.ok(sounds.every(s => s.cancelled));

  // The count-in is independent of the ongoing click track. Cancelling it
  // must also silence the muted stroke already queued for the downbeat.
  now = 30;
  sounds.length = 0;
  const cancelIntro = play(score("4/4", true), { ...rhythm, click: false, muted: [0] }, true);
  assert.deepEqual(sounds.map(s => s.frequency), [1200, 760, 760, 760, 0]);
  closeTo(sounds[4].at, 34.07);
  now = 33;
  cancelIntro();
  assert.ok(sounds.every(s => s.cancelled));
  assert.equal(results.length, 3);
});
