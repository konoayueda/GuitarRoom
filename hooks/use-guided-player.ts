"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { buildPlayback, type Arrangement, type PlaybackPlan } from "@/lib/arrangement";
import { buildChordTimeline, chordCue, chordGap, displayedCue, sameChordShape } from "@/lib/chord-coach";
import { buildDrillPlayback } from "@/lib/drill-playback";
import { buildPickingOrder } from "@/lib/picking-order";
import { useArrangementPlayer, type PlaybackPart } from "@/components/arrangement-player";
import type { CountInBars } from "@/lib/count-in";

type Settings = { rate: number; countIn: CountInBars; part: PlaybackPart };
type Focus = { source: PlaybackPlan; plan: PlaybackPlan; tick: number };
type Drill = { source: PlaybackPlan; plan: PlaybackPlan; settings: Settings };

function indexChords(plan: PlaybackPlan) {
  const points = buildChordTimeline(plan);
  const indexes = new Map(points.map((point, i) => [point, i]));
  const firstInBar = new Map(plan.events
    .filter(event => event.startTick === event.bar.startTick)
    .map(event => [event.bar.occurrenceIndex, event]));
  return { points, indexes, firstInBar };
}

// A drill is a temporary transport over the score. It never rewrites the A/B
// range, the named segment or its saved settings.
export function useGuidedPlayer({
  value, capo, range, loop, active, stopPlayback, settings, locateBar, onStart,
}: {
  value: Arrangement;
  capo: number;
  range?: { from: string; to: string };
  loop: boolean;
  active: boolean;
  stopPlayback: boolean;
  settings: Settings;
  locateBar: (id: string) => void;
  onStart: () => void;
}) {
  const [enabled, setEnabled] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [focus, setFocus] = useState<Focus>();
  const [session, setSession] = useState<Drill>();
  const source = useMemo(() => buildPlayback(value, range), [value, range]);
  const drill = session?.source === source ? session : undefined;
  const current = drill?.settings ?? settings;
  const sounding = useMemo(() => ({ ...value, bpm: value.bpm * current.rate }), [value, current.rate]);
  const player = useArrangementPlayer(
    sounding, capo, active, range, !!drill || loop, stopPlayback,
    current.part, current.countIn, drill?.plan ?? source,
  );
  const preview = !drill && !player.playing && focus?.source === source ? focus : undefined;
  const plan = drill?.plan ?? preview?.plan ?? source;
  const { points, indexes, firstInBar } = useMemo(() => indexChords(plan), [plan]);
  const outside = plan !== source && !drill;
  const tick = player.position
    ? player.position.event.bar.startTick + player.position.tickInBar
    : preview?.tick ?? 0;
  const raw = chordCue(points, plan.totalTicks, tick, !!drill || (loop && !outside));
  const index = raw.current ? indexes.get(raw.current) : undefined;
  const selected = preview && plan.events.find(e => e.startTick === preview.tick);
  const here = player.position?.event ?? selected;
  const cue = displayedCue(raw, here && firstInBar.get(here.bar.occurrenceIndex));
  const following = cue.next ? indexes.get(cue.next) : undefined;
  const before = !cue.current && cue.wraps ? points.at(-1) : points[(index ?? following ?? points.length) - 1];
  const prior = cue.current && raw.current && raw.current.startTick < cue.current.startTick
    ? { ...raw.current, endTick: cue.current.startTick }
    : before?.endTick === cue.current?.startTick ? before
    : cue.current?.startTick === 0 && (player.position?.loopPass ?? 1) > 1 &&
      points.at(-1)?.endTick === plan.totalTicks ? points.at(-1) : undefined;
  const after = points[index !== undefined ? index + 1 : following ?? points.length];
  const canDrill = !!cue.current && !!cue.next && !sameChordShape(cue.current.chord, cue.next.chord);
  const firstBar = plan.bars[0];
  const show = enabled && !!points.length;
  const analyze = show && active;
  const order = useMemo(() => analyze ? buildPickingOrder(plan, value, capo) : undefined,
    [analyze, plan, value, capo]);
  const previewEventId = here?.event.chord ? here.event.id : cue.current?.event.event.id;

  function inspect(id: string) {
    if (player.playing || drill) return;
    // An out-of-range diagram can still be inspected without moving A or B.
    let inspected = source;
    let event = source.events.find(e => e.event.id === id);
    if (!event && range) {
      inspected = buildPlayback(value);
      event = inspected.events.find(e => e.event.id === id);
    }
    if (!event?.event.chord) return;
    setEnabled(true);
    setExpanded(true);
    setFocus({ source, plan: inspected, tick: event.startTick });
  }

  function browse(direction: -1 | 1) {
    const target = direction < 0 ? before : after;
    if (!target || player.playing || drill) return;
    const inside = outside && source.events.find(event =>
      event.event.id === target.event.event.id &&
      event.bar.sectionPass === target.event.bar.sectionPass);
    setFocus(inside ? { source, plan: source, tick: inside.startTick }
      : { source, plan, tick: target.startTick });
    locateBar(target.event.bar.bar.id);
  }

  function start(next?: PlaybackPlan) {
    const playingPlan = next ?? drill?.plan ?? source;
    if (!playingPlan.totalTicks) return;
    setExpanded(false);
    onStart();
    locateBar(playingPlan.bars[0].bar.id);
    void player.play(playingPlan, !!next || !!drill || loop).catch(() =>
      toast.error("暂时无法启动试听，请检查浏览器声音设置。"),
    );
  }

  function enterDrill() {
    if (drill || !canDrill || !cue.current || !cue.next || player.counting) return;
    const slice = buildDrillPlayback(value, plan, {
      startTick: cue.current.startTick,
      endTick: Math.min(cue.next.endTick, cue.next.event.bar.endTick) + (cue.wraps ? plan.totalTicks : 0),
    });
    if (!slice.totalTicks) {
      toast.error("换指范围已变动，请重新点选谱面和弦。");
      return;
    }
    setFocus({ source, plan, tick: cue.current.startTick });
    setSession({ source, plan: slice, settings });
    start(slice);
  }

  function leaveDrill() {
    player.stop();
    setSession(undefined);
    setExpanded(false);
    if (firstBar) locateBar(firstBar.bar.id);
  }

  function stopHere() {
    if (!drill && player.position)
      setFocus({ source, plan, tick: player.position.event.startTick });
    player.stop();
  }

  return {
    player, start, stopHere, leaveDrill, inspect, show, drill,
    practicing: !!player.position && player.position.event.bar ===
      source.bars[player.position.event.bar.occurrenceIndex],
    bpm: sounding.bpm, current, expanded,
    toggle() {
      if (!points.length) {
        toast.info(range ? "选段没有和弦标记，可改练整曲或点选谱面和弦。" : "请先在「写谱」中添加和弦，才能查看换指指导。");
        return;
      }
      setExpanded(false);
      setEnabled(!enabled);
    },
    adjustDrill(change: Partial<Settings>) {
      if (drill) setSession({ ...drill, settings: { ...drill.settings, ...change } });
    },
    currentChord: show ? previewEventId : undefined,
    nextChord: show ? cue.next?.event.event.id : undefined,
    panel: {
      cue, meter: value.meter, capo, outside, gap: chordGap(cue, points[0], plan.totalTicks),
      order, tick, prior, muted: current.part === "vocal",
      playing: player.playing, counting: !!player.counting, pass: player.position?.loopPass ?? 1,
      drill: !!drill, canDrill, enterDrill, leaveDrill,
      hasBefore: !!before, hasAfter: !!after, browse,
      expanded, setExpanded,
    },
  };
}
