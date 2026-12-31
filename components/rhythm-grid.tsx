import { useMemo, type CSSProperties } from "react";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import { durationLabel } from "@/lib/arrangement";
import type { PickingOrder } from "@/lib/picking-order";
import { rightHandCue } from "@/lib/right-hand";
import type { RhythmPattern, RhythmStep } from "@/lib/rhythm-pattern";

function describe(step: RhythmStep, group?: PickingOrder["groups"][number]) {
  switch (step.action) {
    case "mute": return { symbol: "×", label: "切音", detail: "右手轻贴琴弦，止住余音，打出短促的节奏。" };
    case "hold": return { symbol: "—", label: "延续", detail: "保持上一格的琴音，不再拨弦。" };
    case "skip": return { symbol: "·", label: "空挥", detail: "右手随拍摆动，避开琴弦。" };
  }
  const cue = group && rightHandCue(group);
  if (step.action === "down" || step.action === "up") {
    const down = step.action === "down";
    return { symbol: down ? "↓" : "↑", label: down ? "下扫" : "上扫",
      detail: cue?.detail ?? (down ? "从低音弦扫向高音弦。" : "从高音弦扫向低音弦。") };
  }
  if (cue) return {
    symbol: cue.symbol, label: step.action === "bass" ? "低音" :
      cue.kind === "single" ? cue.strings + " 弦" : "同拨", detail: cue.detail,
  };
  return step.action === "bass" ? { symbol: "P", label: "低音", detail: "用拇指弹和弦最低的可弹弦。" } :
    { symbol: "拨", label: "拨弦", detail: "选择要拨响的弦。" };
}

export default function RhythmGrid({ pattern, order, active, playing, counting, select }: {
  pattern: RhythmPattern;
  order: PickingOrder;
  active: number;
  playing: boolean;
  counting: boolean;
  select: (index: number) => void;
}) {
  const { steps, stepTicks, meter } = pattern;
  const perBeat = (meter === "6/8" ? 12 : 24) / stepTicks;
  const entries = useMemo(() => {
    const attacks = new Map(order.groups.map(g => [g.tick, g]));
    return steps.map((step, i) => describe(step, attacks.get(i * stepTicks)));
  }, [steps, stepTicks, order]);
  const current = entries[active], next = entries[(active + 1) % entries.length];
  const count = entries.length;
  const cols = count > 12 ? count / 2 : count;
  const medium = count === 12 && perBeat === 4 ? 4 : cols > 8 ? cols === 9 ? 3 : 6 : cols;
  const small = perBeat === 3 ? 3 : count % 4 === 0 ? 4 : perBeat === 2 ? 2 : 3;
  const labels = perBeat === 4 ? ["", "e", "&", "a"] : perBeat === 3 ? ["", "⅓", "⅔"] : ["", "&"];
  return <section className="rg-panel" aria-label="节奏谱">
    <div className="rg-caption">
      <span>{meter === "6/8" ? "3 + 3 拍组" : meter === "3/4" ? "三拍子" : "四拍子"}
        <i/>每格 {perBeat === 3 ? "三连音" : durationLabel(stepTicks)}</span>
      <span><ChevronRight size={14}/> 重音</span>
    </div>
    <div role="group" aria-label="节奏格" className="rg-cells"
      style={{ "--cols": cols, "--mid": medium, "--small": small } as CSSProperties}>
      {entries.map(({ symbol, label }, i) => {
        const beat = Math.floor(i / perBeat) + 1;
        const accent = steps[i].accent;
        const rest = ["skip", "hold"].includes(steps[i].action);
        return <button type="button" key={i} onClick={() => select(i)}
          data-rest={rest} data-beat={i % perBeat === 0} data-accent={!!accent}
          aria-pressed={i === active && !counting} disabled={playing}
          aria-label={"第 " + (i + 1) + " 格 " + label + (accent ? " 重音" : "")}>
          <small>{labels[i % perBeat] || beat}{accent && <ChevronRight size={13}/>}</small>
          <strong data-long={symbol.length > 3}>
            {symbol === "↓" ? <ArrowDown/> : symbol === "↑" ? <ArrowUp/> : symbol}
          </strong>
          <span>{label}</span>
        </button>;
      })}
    </div>
    <div className="rg-direction">
      <div><b>{counting ? "即将开始" : "第 " + (active + 1) + " 格"}</b>
        {steps[active].accent && <em>重音</em>}{current.detail}</div>
      <span>{active + 1 === count ? "回到" : "下一格"}　{next.label}</span>
    </div>
  </section>;
}
