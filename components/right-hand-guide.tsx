"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, ChevronsUpDown, ListMusic, Music2, X } from "lucide-react";
import type { Arrangement } from "@/lib/arrangement";
import type { useGuidedPlayer } from "@/hooks/use-guided-player";
import { rightHandBar, type RightHandSlot } from "@/lib/right-hand";
import type { RhythmPattern } from "@/lib/rhythm-pattern";
import { extractRhythm } from "@/lib/rhythm-extract";

type Guide = ReturnType<typeof useGuidedPlayer>;
type Props = Guide["right"] & {
  meter: Arrangement["meter"];
  playing: boolean;
  counting: boolean;
  expanded: boolean;
  setExpanded: (value: boolean) => void;
  drill: boolean;
  muted: boolean;
  open: (pattern?: RhythmPattern) => void;
};

const fingers = [
  ["P", "拇指", "6–4"], ["I", "食指", "3"], ["M", "中指", "2"], ["A", "无名指", "1"],
];

function describe(slot: RightHandSlot) {
  const { cue, ringing } = slot;
  if (cue) return cue;
  if (slot.kind === "hold") return {
    symbol: "—", label: "保持", detail: ringing.join("、") + " 弦继续发声，不重拨", strings: "",
  };
  return { symbol: "·", label: "休止", detail: "这一步不拨弦，跟住拍子", strings: "" };
}

function Timeline({ slots, active, select, playing }: {
  slots: RightHandSlot[];
  active: number;
  select: (tick: number) => void;
  playing: boolean;
}) {
  const start = Math.floor(active / 12) * 12;
  return <>
    <div className="rh-cells" aria-label="本小节拍位">
      {slots.slice(start, start + 12).map((slot, i) => {
        const cue = describe(slot);
        return <button key={slot.tick} type="button" disabled={playing}
          data-strong={slot.strong} data-kind={slot.cue?.kind ?? slot.kind}
          aria-pressed={start + i === active}
          aria-label={slot.beat + " 拍 " + (slot.cue?.accent ? "重音 " : "") + cue.label + (cue.strings ? " " + cue.strings + " 弦" : "")}
          onClick={() => select(slot.tick)}>
          <small>{slot.beat}{slot.cue?.accent && <b aria-hidden="true"> &gt;</b>}</small><strong>{cue.symbol}</strong>
          <span>{slot.cue?.kind === "single" ? cue.strings + " 弦" : cue.label}</span>
        </button>;
      })}
    </div>
    {slots.length > 12 && <div className="rh-pages">
      <button type="button" disabled={playing || !start} onClick={() => select(slots[start - 12].tick)}>前 12 格</button>
      <span>{start + 1}–{Math.min(slots.length, start + 12)} / {slots.length}</span>
      <button type="button" disabled={playing || start + 12 >= slots.length}
        onClick={() => select(slots[start + 12].tick)}>后 12 格</button>
    </div>}
  </>;
}

export default function RightHandGuide({
  order, bar, tick, meter, playing, counting, muted, outside, drill,
  expanded, setExpanded, barCount, browseBar, open,
}: Props) {
  const [alternate, setAlternate] = useState(false);
  const [inspection, setInspection] = useState<{ bar: typeof bar; origin: number; tick: number }>();
  const slots = useMemo(() => bar && order
    ? rightHandBar(order, bar, meter, alternate ? "alternate" : "standard") : [],
    [bar, order, meter, alternate]);
  const extraction = useMemo(() => order && bar && !playing
    ? extractRhythm(order, bar, meter) : undefined, [order, bar, meter, playing]);
  if (inspection && (playing || inspection.bar !== bar || inspection.origin !== tick)) {
    setInspection(undefined);
  }
  const showTick = inspection?.tick ?? tick;
  const active = Math.max(0, slots.findLastIndex(s => s.tick <= showTick));
  const current = slots[active];
  if (!bar || !current) return null;
  const cue = describe(current);
  const next = slots[active + 1];
  const launch = <button type="button" className="coach-start" disabled={playing}
    aria-label="节奏型训练" onClick={() => open()}><ListMusic size={16}/>节奏型训练</button>;
  const action = counting ? "预备拍" : (current.cue?.accent ? "重音 · " : "") +
    cue.label + (cue.strings ? " · " + cue.strings + " 弦" : "");
  return <aside className="chord-coach right-guide" aria-label="右手节奏"
    data-expanded={expanded} data-live={playing && !counting} data-index={active}>
    <div className="coach-strip">
      <button type="button" className="coach-expand" aria-label="展开右手详情" aria-expanded={expanded}
        onClick={() => setExpanded(true)}>
        <span className="coach-line"><strong>{cue.symbol}</strong>
          <span>第 {bar.number} 小节 · {current.beat} 拍</span><ChevronsUpDown size={14}/></span>
        <span className="coach-summary">{action}</span>
      </button>
      {launch}
    </div>
    <div className="coach-detail">
      <div className="coach-heading"><Music2 size={17}/><h2>右手节奏</h2>
        <span>{outside ? "选段外预览" : drill ? "跟随专项" : playing ? "跟随播放" : meter}</span>
        <button type="button" aria-label="收起右手详情" className="coach-collapse"
          onClick={() => setExpanded(false)}><X size={18}/></button>
      </div>
      <div className="coach-content">
        <div role="group" className="rh-mode" aria-label="右手指法建议">
          <button type="button" aria-pressed={!alternate} onClick={() => setAlternate(false)}>分弦指法</button>
          <button type="button" aria-pressed={alternate} onClick={() => setAlternate(true)}>I / M 交替</button>
        </div>
        <div className="rh-focus">
          <b data-sweep={current.cue?.kind}>{cue.symbol}</b>
          <div><span>第 {bar.number} 小节 · {current.beat} 拍</span><strong>{action}</strong></div>
          <p>{cue.detail}</p>
        </div>
        <div className="rh-next">
          {extraction?.pattern ?
            <button className="rh-extract" type="button" onClick={() => open(extraction.pattern)}>
              <ListMusic size={15}/>提取本小节</button> : <strong>小节节奏</strong>}
          {next && <span>下一格　{next.beat} 拍 · {describe(next).symbol}</span>}</div>
        <Timeline slots={slots} active={active}
          select={selected => setInspection({ bar, origin: tick, tick: selected })} playing={playing}/>
        {extraction?.reason && <p className="coach-note">{extraction.reason}</p>}
        {current.kind === "attack" && current.ringing.length > 0 &&
          <p className="coach-note">{current.ringing.join("、")} 弦仍在延响。</p>}
        {muted && <p className="coach-note">当前只播放唱音，右手提示仍按吉他声部显示。</p>}
        <div className="rh-legend">
          {fingers.map(([symbol, name, strings]) => <div key={symbol}>
            <b>{symbol}</b>{name}<span>{strings} 弦</span>
          </div>)}
        </div>
        <p className="coach-note">{alternate ? "连续的 1–3 弦单音建议食指与中指交替。其他动作沿用分弦指法。" :
          "指法仅供参考。↓ 下扫从低音弦到高音弦，↑ 上扫方向相反。"}
          {" "}＋ 表示同拨，— 表示保持，· 表示休止。</p>
      </div>
      <div className="coach-bottom">
        {!drill && <>
          <button type="button" aria-label="右手上一小节" disabled={playing || !bar.occurrenceIndex}
            onClick={() => browseBar(-1)}><ChevronLeft size={18}/></button>
          <button type="button" aria-label="右手下一小节" disabled={playing || bar.occurrenceIndex + 1 >= barCount}
            onClick={() => browseBar(1)}><ChevronRight size={18}/></button>
        </>}
        {launch}
      </div>
    </div>
  </aside>;
}
