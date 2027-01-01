"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { audioContext, melodyTone } from "@/lib/audio";
import { scheduleGuitarString } from "@/lib/guitar-sound";
import { rhythmPercussion, scheduleMutedStrum } from "@/lib/rhythm-audio";
import {
  countInPlan,
  scheduleCountInClick,
  type CountInBars,
  type CountInBeat,
} from "@/lib/count-in";
import {
  buildPlayback,
  buildPlaybackAttacks,
  type Arrangement,
  type PlaybackEvent,
  type PlaybackPlan,
} from "@/lib/arrangement";
import {
  createTrainingClock,
  type TrainingRun,
  type TrainingStats,
} from "@/lib/training-tempo";

import { vocalPlayback } from "@/lib/vocal-score";
export type PlaybackPart = "both" | "guitar" | "vocal";

export type PlaybackPosition = {
  event: PlaybackEvent;
  tickInBar: number;
  loopPass: number;
  training?: TrainingStats;
};
export function startArrangementAudio(
  plan: PlaybackPlan,
  arrangement: Arrangement,
  capo: number,
  loop: boolean,
  onPosition: (p: PlaybackPosition) => void,
  onEnd: () => void,
  part: PlaybackPart = "both",
  countIn: CountInBars = 0,
  onCountIn?: (beat: CountInBeat | null) => void,
  training?: TrainingRun,
) {
  const ctx = audioContext();
  const clock = createTrainingClock(plan.totalTicks, arrangement.bpm, training?.tempo);
  const sources = new Set<AudioBufferSourceNode | OscillatorNode>();
  const rhythm = training?.rhythm;
  const accents = rhythm && new Set(rhythm.accents);
  const notes = [
    ...(part === "vocal" || rhythm?.backing === false
      ? []
      : buildPlaybackAttacks(plan, arrangement, capo).map((n) => ({
          ...n,
          sound: "guitar" as const,
        }))),
    ...(part === "guitar" || rhythm?.backing === false
      ? []
      : vocalPlayback(arrangement, plan).map((n) => ({
          ...n,
          sound: "vocal" as const,
        }))),
    ...(rhythm ? rhythmPercussion(arrangement, plan.totalTicks, rhythm) : []),
  ].sort((a, b) => a.startTick - b.startTick);
  if (rhythm?.backing && rhythm.muted.length) {
    // A muted stroke damps every ringing string, even across event boundaries.
    let cutoff = plan.totalTicks;
    for (let i = notes.length - 1; i >= 0; i--) {
      const note = notes[i];
      if (note.sound === "muted") cutoff = note.startTick;
      if (note.sound === "guitar") {
        note.gateTicks = Math.min(note.gateTicks, cutoff - note.startTick);
      }
    }
  }
  // Expanding dense arrangements can consume the entire scheduling lead time.
  const intro = countInPlan({ meter: arrangement.meter, bpm: clock.startBpm }, countIn);
  const introAt = ctx.currentTime + 0.07;
  const startAt = introAt + intro.duration;
  const onePass = clock.cycle(1).start;
  let cursor = 0,
    pass = 0,
    cycle = clock.cycle(0),
    last = -1,
    shown = -1,
    frame = 0,
    closed = false;
  function track(source: AudioBufferSourceNode | OscillatorNode) {
    sources.add(source);
    source.addEventListener("ended", () => sources.delete(source), {
      once: true,
    });
  }
  function add(note: (typeof notes)[number], at: number, now: number) {
    const onset = Math.max(now, at);
    if (note.sound === "click") {
      track(scheduleCountInClick(ctx, onset, note.accent));
      return;
    }
    const accented = !!accents?.has(note.startTick) || (note.sound === "guitar" && !!note.accent);
    if (note.sound === "muted") {
      const until = startAt + cycle.start + plan.totalTicks * cycle.seconds;
      if (until > onset) track(scheduleMutedStrum(ctx, onset, until, accented));
      return;
    }
    const end = at + note.gateTicks * cycle.seconds;
    if (end <= onset) return;
    if (note.sound === "guitar" && note.technique === "mute") {
      track(scheduleMutedStrum(ctx, onset, end, accented));
      return;
    }
    const start = onset + Math.min(note.delaySeconds, (end - onset) * 0.5);
    track(note.sound === "vocal"
      ? melodyTone(note.midi, start, end)
      : scheduleGuitarString(ctx, note.midi, start, accented ? 0.39 : 0.26, end, arrangement.tone, note));
  }
  function schedule() {
    if (closed || !notes.length) return;
    const now = ctx.currentTime;
    while (true) {
      if (cursor >= notes.length) {
        if (!loop) return;
        cursor = 0;
        cycle = clock.cycle(++pass);
      }
      const note = notes[cursor],
        at = startAt + cycle.start + note.startTick * cycle.seconds;
      // Schedule the first attack with the clicks, before the UI starts
      // counting. All subsequent attacks retain the normal look-ahead.
      if (at >= now + 0.12 && !(countIn && !pass && note.startTick === 0)) return;
      if (at >= now - 0.025) add(note, at, now);
      cursor++;
    }
  }
  const timer = setInterval(schedule, 25);
  function interrupted() {
    if (closed || ctx.state === "running") return;
    close();
    onEnd();
  }
  function close(report = true) {
    if (closed) return;
    closed = true;
    // Sample the audio clock here rather than using the previous paint.
    // Stopping between frames can complete another loop. Count-in and any
    // time spent waiting for audioContext.resume() are before startAt.
    const elapsed = ctx.currentTime - startAt;
    if (training) ctx.removeEventListener("statechange", interrupted);
    clearInterval(timer);
    cancelAnimationFrame(frame);
    for (const source of sources) {
      try {
        source.stop();
      } catch {}
    }
    sources.clear();
    if (report && training && elapsed > 0) {
      const stats = clock.stats(loop ? elapsed : Math.min(elapsed, onePass));
      if (stats.elapsedMs) training.onFinish(stats);
    }
  }
  function paint() {
    if (closed) return;
    const now = ctx.currentTime;
    const elapsed = now - startAt;
    if (elapsed < 0 && countIn) {
      const index = Math.min(
        intro.beats.length - 1,
        Math.max(0, Math.floor((now - introAt) / intro.interval)),
      );
      if (shown !== index) {
        shown = index;
        onCountIn?.(intro.beats[index]);
      }
    } else if (shown !== -1) {
      shown = -1;
      onCountIn?.(null);
    }
    if (elapsed >= 0) {
      const point = clock.position(elapsed);
      const { completedLoops, tick } = point;
      if (!loop && completedLoops) {
        close();
        onEnd();
        return;
      }
      const absolute = completedLoops * plan.totalTicks + tick;
      if (absolute === last) {
        frame = requestAnimationFrame(paint);
        return;
      }
      last = absolute;
      const entry = plan.events.find(
        (e) => tick >= e.startTick && tick < e.endTick,
      );
      if (entry)
        onPosition({
          event: entry,
          tickInBar: tick - entry.bar.startTick,
          loopPass: completedLoops + 1,
          ...(training ? { training: clock.stats(elapsed, point) } : {}),
        });
    }
    frame = requestAnimationFrame(paint);
  }
  try {
    if (training) ctx.addEventListener("statechange", interrupted);
    intro.beats.forEach(({ accent }, index) => {
      track(scheduleCountInClick(ctx, introAt + index * intro.interval, accent));
    });
    schedule();
    if (countIn) {
      shown = 0;
      onCountIn?.(intro.beats[0]);
    }
    frame = requestAnimationFrame(paint);
  } catch (error) {
    // A failed audio setup never establishes a training session.
    close(false);
    throw error;
  }
  return close;
}
export function useArrangementPlayer(
  arrangement: Arrangement,
  capo: number,
  active: boolean,
  range: { from: string; to: string } | undefined,
  loop: boolean,
  stopWhen = false,
  part: PlaybackPart = "both",
  countIn: CountInBars = 0,
  planOverride?: PlaybackPlan,
) {
  const [playing, setPlaying] = useState(false),
    [counting, setCounting] = useState<CountInBeat | null>(null),
    [initialTraining, setInitialTraining] = useState<TrainingStats | null>(null),
    [position, setPosition] = useState<PlaybackPosition | null>(null);
  const dispose = useRef<(() => void) | null>(null),
    generation = useRef(0);
  const requested = useRef<{ plan?: PlaybackPlan; loop: boolean } | null>(null);
  const stop = useCallback(() => {
    generation.current++;
    requested.current = null;
    dispose.current?.();
    dispose.current = null;
    setPlaying(false);
    setCounting(null);
    setInitialTraining(null);
    setPosition(null);
  }, []);
  useEffect(() => {
    // Changes to the score or transport invalidate scheduled browser audio.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    stop();
    return () => {
      // This is a cancellation counter, not a mounted DOM ref.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++;
      dispose.current?.();
      dispose.current = null;
    };
  }, [arrangement, capo, active, range?.from, range?.to, part, countIn, stop]);
  useEffect(() => {
    // A single user gesture can start a drill and switch the controls to
    // that same plan. Only a *different* plan invalidates the pending sound.
    const run = requested.current;
    if (run && (run.plan !== planOverride || run.loop !== loop)) {
      stop();
    }
  }, [planOverride, loop, stop]);
  useEffect(() => {
    // Starting the metronome stops any independently scheduled arrangement audio.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stopWhen) stop();
  }, [stopWhen, stop]);
  async function play(override = planOverride, repeat = loop, training?: TrainingRun) {
    stop();
    const run = generation.current;
    const plan = override ?? buildPlayback(arrangement, range);
    if (!plan.totalTicks || !active) return;
    requested.current = { plan: override, loop: repeat };
    await audioContext().resume();
    if (run !== generation.current) return;
    dispose.current = startArrangementAudio(
      plan,
      arrangement,
      capo,
      repeat,
      setPosition,
      () => {
        dispose.current = null;
        requested.current = null;
        setPlaying(false);
        setCounting(null);
        setInitialTraining(null);
        setPosition(null);
      },
      part,
      countIn,
      setCounting,
      training,
    );
    if (training) setInitialTraining({
      bpm: training.tempo?.startBpm ?? arrangement.bpm, completedLoops: 0, elapsedMs: 0,
    });
    setPlaying(true);
  }
  return { playing, counting, position, play, stop, training: position?.training ?? initialTraining };
}
