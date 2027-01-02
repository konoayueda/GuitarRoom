import assert from "node:assert/strict";
import { test } from "node:test";
import { startArrangementAudio, type PlaybackPosition } from "../components/arrangement-player";
import { buildPlayback, EMPTY_ARRANGEMENT, makeEvent, type Arrangement } from "../lib/arrangement";
import { CHORDS } from "../lib/chords";
import { buildDrillPlayback } from "../lib/drill-playback";
import {
  createTrainingClock, isTrainingTempo, type TrainingStats, type TrainingTempo,
} from "../lib/training-tempo";

const tempo: TrainingTempo = { startBpm: 60, targetBpm: 90, stepBpm: 20, everyLoops: 2 };

test("只在完整的两遍后提速，最后一步截到目标，速度与完成记录分别取值", () => {
  const clock = createTrainingClock(48, 96, tempo);
  assert.deepEqual(clock.position(3.99999), { bpm: 60, completedLoops: 1, tick: 47 });
  assert.deepEqual(clock.stats(4), { bpm: 80, completedBpm: 60, completedLoops: 2, elapsedMs: 4000 });
  assert.deepEqual(clock.position(4.75), { bpm: 80, completedLoops: 2, tick: 24 });
  assert.deepEqual(clock.stats(7), { bpm: 90, completedBpm: 80, completedLoops: 4, elapsedMs: 7000 });
  assert.deepEqual(clock.stats(9), { bpm: 90, completedBpm: 90, completedLoops: 5, elapsedMs: 9000 });
  assert.equal(clock.cycle(30004).start, 40007);
  assert.deepEqual(clock.position(40007), { bpm: 90, completedLoops: 30004, tick: 0 });
});

test("非整拍选段与小数倍率共用时钟，首尾拍点逐遍可逆", () => {
  for (const ticks of [2, 25, 72, 327]) {
    for (const speed of [undefined, { ...tempo, startBpm: 47.25, stepBpm: 3, everyLoops: 3 }]) {
      const clock = createTrainingClock(ticks, 15.75, speed);
      for (const pass of [0, 1, 2, 3, 4, 17, 40, 100, 40000]) {
        const { start, seconds, bpm } = clock.cycle(pass);
        assert.equal(bpm, speed ? Math.min(90, 47.25 + Math.floor(pass / 3) * 3) : 15.75);
        assert.deepEqual(clock.position(start), { completedLoops: pass, tick: 0, bpm });
        assert.deepEqual(clock.position(start + (ticks - 1) * seconds),
          { completedLoops: pass, tick: ticks - 1, bpm });
      }
    }
  }
});

test("损坏的阶梯设置或空循环不会进入播放排程", () => {
  assert.ok(isTrainingTempo(tempo));
  assert.ok(isTrainingTempo({ ...tempo, targetBpm: tempo.startBpm }));
  assert.equal(isTrainingTempo(null), false);
  for (const bad of [
    { stepBpm: 0 }, { stepBpm: 21 }, { stepBpm: 1.1 },
    { everyLoops: 0 }, { everyLoops: 2.5 }, { everyLoops: Infinity },
    { startBpm: NaN }, { startBpm: -1 }, { targetBpm: 59 }, { targetBpm: 241 },
  ]) {
    const invalid = { ...tempo, ...bad };
    assert.equal(isTrainingTempo(invalid), false);
    assert.throws(() => createTrainingClock(72, 96, invalid), RangeError);
  }
  assert.throws(() => createTrainingClock(0, 96), RangeError);
  assert.throws(() => createTrainingClock(72, 0), RangeError);
});

// Drive the production scheduler from a controlled audio clock. The two
// chords start on beat two in a 6/8 bar, and occupy just four eighth notes.
test("专项排程、游标、预备拍与退出统计共用音频时间，中断与重复停止只结算一次", t => {
  let now = 100, state = "running", failSetup = false;
  let paint: (() => void) | undefined, schedule: (() => void) | undefined;
  const audioEvents = new EventTarget();
  const sounds: { kind: string; at: number; end: number; cancelled: boolean }[] = [];
  function source(kind: string) {
    const event = { kind, at: 0, end: 0, cancelled: false };
    return {
      frequency: { value: 0 }, playbackRate: { value: 1 },
      connect() {}, disconnect() {}, addEventListener() {},
      start(at: number) { event.at = at; sounds.push(event); },
      stop(at?: number) {
        if (at === undefined) event.cancelled = true;
        else event.end = at;
      },
    };
  }
  class Context {
    get currentTime() { return now; }
    get state() { return state; }
    addEventListener = audioEvents.addEventListener.bind(audioEvents);
    removeEventListener = audioEvents.removeEventListener.bind(audioEvents);
    sampleRate = 8000;
    createBuffer(_: number, size: number) {
      return { getChannelData: () => new Float32Array(size) };
    }
    createBufferSource() { return source("guitar"); }
    createOscillator() { return source("oscillator"); }
    createGain() {
      return {
        connect() {}, disconnect() {},
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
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
  replace("requestAnimationFrame", (fn: () => void) => {
    if (failSetup) {
      now += 0.25;
      throw new Error("setup failed");
    }
    paint = fn;
    return 1;
  });
  replace("cancelAnimationFrame", () => { paint = undefined; });
  replace("setInterval", (fn: () => void) => { schedule = fn; return 1; });
  replace("clearInterval", () => { schedule = undefined; });

  const chords = CHORDS.slice(0, 2).map(chord => ({
    ...makeEvent(chord, 24), notes: [{ stringIndex: 4, fret: 1, offsetTick: 0, durationTicks: 24 }],
  }));
  const music: Arrangement = {
    ...EMPTY_ARRANGEMENT, meter: "6/8", bpm: 96,
    sections: [{ id: "s", label: "A", repeat: 1, bars: [{
      id: "a", events: [makeEvent(null, 12), ...chords, makeEvent(null, 12)],
      vocalNotes: [12, 36].map(tick => ({ id: "v" + tick, tick, durationTicks: 24, degree: 1, octave: 0 })),
    }] }],
  };
  const drill = buildDrillPlayback(music, buildPlayback(music), { startTick: 12, endTick: 60 });
  const positions: PlaybackPosition[] = [], results: TrainingStats[] = [];
  const counts: number[] = [];
  let ended = 0;
  const play = (countIn: 0 | 1, speed?: TrainingTempo) => startArrangementAudio(
    drill, music, 3, true, p => positions.push(p), () => ended++,
    "both", countIn, beat => counts.push(beat?.remaining ?? 0),
    { tempo: speed, onFinish: result => results.push(result) },
  );
  const cancel = play(1, tempo);
  now += 3;
  cancel();
  assert.equal(results.length, 0);
  assert.ok(sounds.every(s => s.cancelled));
  assert.equal(positions.length, 0);

  // No count-in still reserves 70 ms of scheduler lead time.
  const abandon = play(0, tempo);
  now += 0.05;
  abandon();
  assert.equal(results.length, 0);

  now = 200;
  sounds.length = counts.length = 0;
  const stop = play(1, tempo);
  const first = 203.07;
  assert.equal(sounds.length, 8);
  assert.deepEqual(sounds.slice(0, 6).map(s => s.at), [200.07, 200.57, 201.07, 201.57, 202.07, 202.57]);
  const onset = [0, 1, 2, 3, 4, 4.75, 5.5, 6.25, 7, 7 + 2 / 3];
  for (const [i, offset] of onset.entries()) {
    now = first + offset - 0.05;
    schedule!();
    paint!();
    if (i === 4) assert.equal(positions.at(-1)?.training?.bpm, 60);
    now = first + offset;
    paint!();
    const current = positions.at(-1)!;
    const bpm = i < 4 ? 60 : i < 8 ? 80 : 90;
    assert.equal(current.training?.bpm, bpm);
    assert.equal(current.loopPass, Math.floor(i / 2) + 1);
    assert.equal(current.tickInBar, i % 2 ? 36 : 12);
    assert.equal(sounds.length, 6 + 2 * (i + 1));
    for (const sound of sounds.slice(-2)) {
      assert.ok(Math.abs(sound.at - now) < 1e-9);
      assert.ok(Math.abs(sound.end - (now + 60 / bpm + 0.01)) < 1e-9);
    }
  }
  assert.deepEqual(counts, [6, 1, 0]);
  // The next boundary occurred since the last UI frame. Stop must read now.
  now = first + 8.375;
  stop();
  stop();
  assert.deepEqual(results, [{ bpm: 90, completedBpm: 90, completedLoops: 5, elapsedMs: 8375 }]);
  assert.equal(ended, 0);
  assert.ok(sounds.every(s => s.cancelled));

  now = 400;
  const close = play(0);
  now = 400.57;
  state = "interrupted";
  audioEvents.dispatchEvent(new Event("statechange"));
  now += 100;
  state = "running";
  audioEvents.dispatchEvent(new Event("statechange"));
  close();
  assert.equal(ended, 1);
  assert.equal(results.length, 2);
  assert.deepEqual(results[1], { bpm: 96, elapsedMs: 500, completedLoops: 0 });
  assert.equal(paint, undefined);
  assert.equal(schedule, undefined);

  now = 600;
  const ordinary = startArrangementAudio(drill, music, 0, false, p => positions.push(p), () => ended++);
  now += 0.1;
  paint!();
  assert.equal(positions.at(-1)?.training, undefined);
  now += 1.25;
  paint!();
  ordinary();
  assert.equal(ended, 2);
  assert.equal(results.length, 2);

  // Ordinary guided playback reports the actual passage once, with no
  // preparatory bars or waiting for the final animation frame.
  const guided: TrainingStats[] = [];
  now = 700;
  const finish = startArrangementAudio(drill, music, 0, false, () => {}, () => ended++,
    "both", 2, undefined, { onFinish: stats => guided.push(stats) });
  now += 9;
  paint!();
  finish();
  assert.deepEqual(guided, [{ bpm: 96, completedBpm: 96, completedLoops: 1, elapsedMs: 1250 }]);
  assert.equal(ended, 3);

  failSetup = true;
  assert.throws(() => play(0, tempo), /setup failed/);
  assert.equal(results.length, 2);
  assert.equal(schedule, undefined);
});
