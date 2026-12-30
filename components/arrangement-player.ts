"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { audioContext, pluck, melodyTone } from "@/lib/audio";
import {
  countInPlan,
  scheduleCountInClick,
  type CountInBars,
  type CountInBeat,
} from "@/lib/count-in";
import {
  buildPlayback,
  buildPlaybackAttacks,
  tickSeconds,
  type Arrangement,
  type PlaybackEvent,
  type PlaybackPlan,
} from "@/lib/arrangement";

import { vocalPlayback } from "@/lib/vocal-score";
export type PlaybackPart = "both" | "guitar" | "vocal";

export type PlaybackPosition = {
  event: PlaybackEvent;
  tickInBar: number;
  loopPass: number;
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
) {
  const ctx = audioContext(),
    seconds = tickSeconds(arrangement.bpm);
  const sources = new Set<AudioBufferSourceNode | OscillatorNode>();
  const notes = [
    ...(part === "vocal"
      ? []
      : buildPlaybackAttacks(plan, arrangement, capo).map((n) => ({
          ...n,
          sound: "guitar" as const,
        }))),
    ...(part === "guitar"
      ? []
      : vocalPlayback(arrangement, plan).map((n) => ({
          ...n,
          sound: "vocal" as const,
        }))),
  ].sort((a, b) => a.startTick - b.startTick);
  // Expanding dense arrangements can consume the entire scheduling lead time.
  const intro = countInPlan(arrangement, countIn);
  const introAt = ctx.currentTime + 0.07;
  const startAt = introAt + intro.duration;
  let cursor = 0,
    pass = 0,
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
  function add(
    midi: number,
    at: number,
    end: number,
    sound: "guitar" | "vocal",
  ) {
    const source =
      sound === "vocal"
        ? melodyTone(midi, at, end)
        : pluck(midi, at, 0.26, end);
    track(source);
  }
  function schedule() {
    if (closed || !notes.length) return;
    const now = ctx.currentTime;
    while (true) {
      if (cursor >= notes.length) {
        if (!loop) return;
        cursor = 0;
        pass++;
      }
      const note = notes[cursor],
        at = startAt + (pass * plan.totalTicks + note.startTick) * seconds;
      // Schedule the first attack with the clicks, before the UI starts
      // counting. All subsequent attacks retain the normal look-ahead.
      if (at >= now + 0.12 && !(countIn && !pass && note.startTick === 0)) return;
      if (at >= now - 0.025) {
        const end = at + note.gateTicks * seconds;
        const start =
          Math.max(now, at) +
          Math.min(
            note.delaySeconds,
            Math.max(0, (end - Math.max(now, at)) * 0.5),
          );
        if (end > start) add(note.midi, start, end, note.sound);
      }
      cursor++;
    }
  }
  const timer = setInterval(schedule, 25);
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    cancelAnimationFrame(frame);
    for (const source of sources) {
      try {
        source.stop();
      } catch {}
    }
    sources.clear();
  }
  function paint() {
    if (closed) return;
    const now = ctx.currentTime;
    const absolute = Math.floor((now - startAt) / seconds);
    if (absolute < 0 && countIn) {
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
    if (!loop && absolute >= plan.totalTicks) {
      close();
      onEnd();
      return;
    }
    if (absolute >= 0 && absolute !== last) {
      last = absolute;
      const tick = absolute % plan.totalTicks;
      const entry = plan.events.find(
        (e) => tick >= e.startTick && tick < e.endTick,
      );
      if (entry)
        onPosition({
          event: entry,
          tickInBar: tick - entry.bar.startTick,
          loopPass: Math.floor(absolute / plan.totalTicks) + 1,
        });
    }
    frame = requestAnimationFrame(paint);
  }
  try {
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
    close();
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
  async function play(override = planOverride, repeat = loop) {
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
        setPosition(null);
      },
      part,
      countIn,
      setCounting,
    );
    setPlaying(true);
  }
  return { playing, counting, position, play, stop };
}
