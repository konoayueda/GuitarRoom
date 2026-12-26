import assert from "node:assert/strict";
import { test } from "node:test";
import { startArrangementAudio } from "../components/arrangement-player";
import { buildPlayback, EMPTY_ARRANGEMENT, makeBar } from "../lib/arrangement";
import { countInPlan, type CountInBeat } from "../lib/count-in";

test("预备拍按实际倍速和拍号计时，6/8 以八分音符计拍", () => {
  for (const meter of ["4/4", "3/4", "6/8"] as const) {
    for (const rate of [0.5, 0.75, 1]) {
      for (const bars of [0, 1, 2] as const) {
        const bpm = 96 * rate;
        const plan = countInPlan({ bpm, meter }, bars);
        const pulses = meter === "6/8" ? 6 : meter === "4/4" ? 4 : 3;
        assert.equal(plan.beats.length, bars * pulses);
        assert.equal(plan.interval, (meter === "6/8" ? 30 : 60) / bpm);
        assert.equal(plan.duration, bars * (meter === "4/4" ? 4 : 3) * 60 / bpm);
        for (const [index, beat] of plan.beats.entries()) {
          assert.equal(beat.remaining, bars * pulses - index);
          assert.equal(beat.bar, Math.floor(index / pulses) + 1);
          assert.equal(beat.beat, index % pulses + 1);
          assert.equal(beat.accent, beat.beat === 1 ? "strong" :
            meter === "6/8" && beat.beat === 4 ? "secondary" : "light");
        }
      }
    }
  }
});

// Run the production scheduler against a manually stepped Web Audio clock.
// No wall-clock sleeps, device access or browser autoplay permissions.
test("预备拍与首音共用时钟，循环不重复倒数，取消会停止已排队的所有音源", t => {
  let now = 10;
  let render: (() => void) | undefined;
  let schedule: (() => void) | undefined;
  const started: { at: number; hz: number; cancelled: boolean }[] = [];
  class TestContext {
    get currentTime() { return now; }
    createGain() {
      return {
        connect() {}, disconnect() {},
        gain: {
          setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
        },
      };
    }
    createOscillator() {
      const sound = { at: 0, hz: 0, cancelled: false };
      const frequency = { value: 0 };
      return {
        frequency,
        connect() {}, disconnect() {}, addEventListener() {},
        start(at: number) {
          sound.at = at;
          sound.hz = frequency.value;
          started.push(sound);
        },
        stop(at?: number) { if (at === undefined) sound.cancelled = true; },
      };
    }
  }
  const replace = (key: string, value: unknown) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
  replace("AudioContext", TestContext);
  replace("requestAnimationFrame", (callback: () => void) => { render = callback; return 1; });
  replace("cancelAnimationFrame", () => { render = undefined; });
  replace("setInterval", (callback: () => void) => { schedule = callback; return 1; });
  replace("clearInterval", () => { schedule = undefined; });

  const bar = makeBar("6/8");
  bar.vocalNotes = [{ id: "v", tick: 0, degree: 1, octave: 0, durationTicks: 12 }];
  const arrangement = {
    ...EMPTY_ARRANGEMENT, bpm: 120, meter: "6/8" as const,
    sections: [{ id: "s", label: "A", repeat: 1, bars: [bar] }],
  };
  const plan = buildPlayback(arrangement);
  const beats: (CountInBeat | null)[] = [];
  const positions: number[] = [];
  const start = (count?: 0 | 1 | 2) => startArrangementAudio(
    plan, arrangement, 0, true, p => positions.push(p.loopPass), () => {},
    "vocal", count, beat => beats.push(beat),
  );
  const cancel = start(2);
  assert.equal(started.length, 13);
  assert.deepEqual(started.slice(0, 6).map(s => s.hz), [1200, 760, 760, 980, 760, 760]);
  started.forEach(({ at }, index) => assert.equal(at, 10.07 + index * 0.25));
  assert.equal(beats.at(-1)?.remaining, 12);
  now = 11.58;
  render!();
  assert.equal(beats.at(-1)?.remaining, 6);
  assert.equal(beats.at(-1)?.bar, 2);
  assert.deepEqual(positions, []);
  cancel();
  assert.ok(started.every(s => s.cancelled));
  assert.equal(render, undefined);
  assert.equal(schedule, undefined);

  started.length = 0;
  now = 20;
  const stop = start(1);
  now = 21.58;
  render!();
  assert.equal(beats.at(-1), null);
  assert.deepEqual(positions, [1]);
  now = 23;
  schedule!();
  now = 23.08;
  render!();
  assert.deepEqual(positions, [1, 2]);
  assert.equal(started.length, 8);
  assert.equal(started[6].at, 21.57);
  assert.equal(started[7].at, 23.07);
  stop();

  for (const count of [0, undefined] as const) {
    started.length = beats.length = 0;
    const close = start(count);
    assert.deepEqual(beats, []);
    assert.equal(started.length, 1);
    assert.equal(started[0].at, now + 0.07);
    close();
  }
});
