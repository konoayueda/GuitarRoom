import assert from "node:assert/strict";
import { test } from "node:test";
import { barTicks, buildPlayback, EMPTY_ARRANGEMENT, makeEvent, type Arrangement } from "../lib/arrangement";
import type { MicFrame } from "../lib/microphone";
import { buildScoreTargets } from "../lib/performance-score";
import { beginTake, collectNotes, durationMs, type PerformancePiece, type TakeOptions } from "../lib/performance-take";

function piece(meter: Arrangement["meter"] = "4/4", bpm = 120): PerformancePiece {
  const duration = barTicks(meter);
  const music: Arrangement = {
    ...EMPTY_ARRANGEMENT, meter, bpm: 160,
    sections: [{ id: "a", label: "主歌", repeat: 1, bars: [{ id: "b", events: [{
      ...makeEvent(null, duration),
      notes: [0, duration / 2, duration - 2].map(offsetTick => ({ stringIndex: 5, fret: 5, offsetTick })),
    }] }] }],
  };
  return { scoreId: "piece", label: "整曲", plan: buildPlayback(music), music, capo: 0, bpm, countIn: 1 };
}

const mic = (time: number, extra: Partial<MicFrame> = {}): MicFrame => ({ time, rms: 0, peak: 0, ...extra });
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, String(actual) + " ≠ " + expected);

// Only the click synthesizer is available. Scheduling a guitar or vocal
// sample in the same room as the microphone would fail this fixture.
function session(song: PerformancePiece, settings: Partial<TakeOptions> = {}) {
  let now = 10;
  const sounds: { at: number; hz: number; cancelled: number }[] = [];
  const context = {
    get currentTime() { return now; },
    destination: {},
    createOscillator() {
      const sound = { at: 0, hz: 0, cancelled: 0 };
      return {
        frequency: { value: 0 },
        connect() {}, disconnect() {}, addEventListener() {},
        start(at: number) {
          sound.at = at;
          sound.hz = this.frequency.value;
          sounds.push(sound);
        },
        stop(at?: number) { if (at === undefined) sound.cancelled++; },
      };
    },
    createGain() {
      return {
        connect() {}, disconnect() {},
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
      };
    },
  };
  const targets = buildScoreTargets(song.plan, { ...song.music, bpm: song.bpm }, song.capo);
  const take = beginTake(context as unknown as AudioContext, song, targets,
    { countIn: 0, click: false, latencyMs: 0, a4: 440, ...settings });
  const first = take.frame(mic(now))!;
  const start = now - first.position.elapsed / 1000;
  function advance(ms: number, extra: Partial<MicFrame> = {}) {
    now = start + ms / 1000;
    return take.frame(mic(now, extra));
  }
  return { start, first, targets, advance, stop: take.stop, sounds };
}

test("起音采用检测到的实际时间，忽略瞬态和低置信度基频，稳定段取中位数", () => {
  const input = collectNotes(10, 1000, 0);
  function read(ms: number, hz: number, confidence = 1) {
    input.frame(mic(10 + ms / 1000, { hz, confidence }));
  }
  read(-50, 220);
  assert.equal(input.notes.length, 0);
  input.frame(mic(10.03, { onset: 10, hz: 1200, confidence: 1 }));
  read(60, 1200);
  read(75, 140, 0.6);
  assert.deepEqual(input.notes, [{ ms: 0 }]);
  read(90, 441);
  read(120, 440);
  read(150, 880);
  read(180, 220);
  assert.deepEqual(input.notes, [{ ms: 0, hz: 441 }]);
});

test("新起音切断上次基频归属，收尾窗口之外的新音也不能污染最后一拨", () => {
  const input = collectNotes(0, 1000, 0);
  input.frame(mic(0, { onset: 0 }));
  input.frame(mic(0.09, { onset: 0.08, hz: 220, confidence: 1 }));
  input.frame(mic(0.16, { hz: 330, confidence: 1 }));
  input.frame(mic(1.06, { onset: 1.06 }));
  input.frame(mic(1.16, { onset: 1.151, hz: 880, confidence: 1 }));
  input.frame(mic(1.19, { hz: 880, confidence: 1 }));
  assert.deepEqual(input.notes, [{ ms: 0 }, { ms: 80, hz: 330 }, { ms: 1060 }]);
});

test("正负延迟补偿只平移有效收音区间，原始偏移仍交给匹配器", () => {
  for (const delay of [90, -70]) {
    const input = collectNotes(20, 1500, delay);
    for (const ms of [-170, -145, 0, 1645, 1670]) {
      const onset = 20 + (ms + delay) / 1000;
      input.frame(mic(onset, { onset }));
    }
    assert.deepEqual(input.notes.map(n => Math.round(n.ms)), [-145 + delay, delay, 1645 + delay]);
  }
});

test("6/8 两小节预备拍和一遍演奏共用实速，重拍位置正确，预备输入与收尾不计分", () => {
  const song = piece("6/8");
  const run = session(song, { countIn: 2, click: true });
  close(durationMs(song), 1500);
  assert.equal(run.first.position.remaining, 12);
  assert.equal(run.first.position.count, 6);
  for (let beat = 0; beat < 18; beat++) {
    const ms = (beat - 12) * 250;
    run.advance(ms - 75);
    const { position } = run.advance(ms + 10, beat < 12 ? { onset: run.start + ms / 1000 } : {})!;
    assert.equal(position.beat, 1 + beat % 6);
    assert.equal(position.remaining, Math.max(0, 12 - beat));
    assert.equal(position.played, 0);
    close(position.elapsed, ms + 10);
  }
  const accents = [1200, 760, 760, 980, 760, 760];
  assert.deepEqual(run.sounds.map(s => s.hz), [...accents, ...accents, ...accents]);
  run.sounds.forEach((s, i) => close(s.at, run.start - 3 + i * 0.25));
  assert.equal(run.advance(1500)!.result, undefined);
  assert.equal(run.advance(1900, { onset: run.start + 1.9 })!.result!.total, null);
  assert.equal(run.sounds.length, 18);
});

test("高速六八拍最后一声预备拍与首音相距小于 150ms 时仍排除预备输入", () => {
  const run = session(piece("6/8", 240), { countIn: 1 });
  assert.equal(run.advance(-120, { onset: run.start - 0.125 })!.position.played, 0);
  assert.equal(run.advance(-20, { onset: run.start - 0.025 })!.position.played, 1);
});

test("关闭声音也有可视预备拍，延迟补偿后按第一拍对齐，尾音在结算前仍能取得音高", () => {
  const run = session(piece(), { countIn: 1, latencyMs: 120, a4: 442 });
  assert.equal(run.first.position.remaining, 4);
  assert.equal(run.advance(-250)!.position.remaining, 1);
  for (const [i, target] of run.targets.entries()) {
    const ms = target.ms + 120;
    const attack = run.advance(ms + 10, { onset: run.start + ms / 1000 });
    assert.equal(attack!.position.current, i);
    assert.equal(attack!.position.played, i + 1);
    assert.equal(attack!.result, undefined);
    run.advance(ms + 95, { hz: 442, confidence: 0.95 });
  }
  assert.equal(run.advance(2400)!.result, undefined);
  const result = run.advance(2470)!.result!;
  assert.equal(result.onTime, 3);
  assert.equal(result.pitchCorrect, 3);
  assert.equal(result.total, 100);
  close(result.meanOffsetMs!, 0);
  close(result.rows[2].cents!, 0);
  assert.equal(run.advance(2600), undefined);
  assert.equal(run.sounds.length, 0);
});

test("静音或无起音时无成绩，关闭预备拍仍保留提前弹奏的检测余量", () => {
  const run = session(piece("3/4", 67.5));
  assert.equal(run.first.position.remaining, 0);
  assert.ok(run.first.position.elapsed <= -150);
  close(durationMs(piece("3/4", 67.5)), 3 * 60000 / 67.5);
  run.advance(0, { hz: 440, confidence: 1 });
  const result = run.advance(3100)!.result!;
  assert.equal(result.played, 0);
  assert.equal(result.total, null);
  assert.equal(result.matched, 0);
});

test("预备中或演奏中主动取消均停止已排拍点，迟到帧不会继续排拍或产生结果", () => {
  for (const countIn of [0, 1] as const) {
    const run = session(piece(), { countIn, click: true });
    const firstBeat = countIn ? -2000 : 0;
    run.advance(firstBeat - 50);
    assert.equal(run.sounds.length, 1);
    run.advance(firstBeat + 10, { onset: run.start + firstBeat / 1000 });
    run.stop();
    run.stop();
    assert.equal(run.sounds[0].cancelled, 1);
    assert.equal(run.advance(firstBeat + 450), undefined);
    assert.equal(run.advance(2600), undefined);
    assert.equal(run.sounds.length, 1);
  }
});
