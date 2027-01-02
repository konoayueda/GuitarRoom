"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { Check, Flame, Pencil, Target } from "lucide-react";
import { practiceDuration } from "@/lib/practice-entry";
import { practiceSeries, practiceStreak, type PracticeEvent } from "@/lib/practice-stats";

function GoalDial({ ms, goal }: { ms: number; goal: number }) {
  const progress = Math.min(1, ms / (goal * 60000));
  return <div className="pc-dial" aria-hidden>
    <svg viewBox="0 0 128 128" fill="none">
      <circle cx="64" cy="64" r="62" stroke="#efd59e" strokeOpacity=".48" />
      <circle cx="64" cy="64" r="58" stroke="#edd5a5" strokeOpacity=".65"
        strokeWidth="3.5" pathLength="120" strokeDasharray=".5 1.5" />
      <circle cx="64" cy="64" r="50" stroke="#57685c" strokeWidth="7" />
      {progress > 0 && <circle cx="64" cy="64" r="50" pathLength="100"
        transform="rotate(-90 64 64)" stroke="#f3cd8e" strokeWidth="7" strokeLinecap="round"
        strokeDasharray={progress * 100 + " 100"} />}
    </svg>
    {progress === 1 ? <Check size={40} /> : <span>{Math.floor(progress * 100)}<small>%</small></span>}
  </div>;
}

const shortDay = (day: string) => Number(day.slice(5, 7)) + "/" + Number(day.slice(-2));

export default function PracticeOverview({ events, today, goal, selectedDay, editGoal, selectDay }: {
  events: PracticeEvent[];
  today: string;
  goal: number;
  selectedDay: string;
  editGoal: () => void;
  selectDay: (day: string) => void;
}) {
  const [range, setRange] = useState(7);
  const chart = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const frame = chart.current;
    if (frame) frame.scrollLeft = frame.scrollWidth;
  }, [range]);
  const series = practiceSeries(events, range, today);
  const current = series[series.length - 1];
  const target = goal * 60000;
  const streak = practiceStreak(events, today);
  const peak = Math.max(...series.map(point => point.ms), target);
  const total = series.reduce((ms, point) => ms + point.ms, 0);
  const activeDays = series.filter(point => point.count).length;
  return <section className="pc-overview" aria-label="全曲库练习概览">
    <div className="pc-today">
      <div className="pc-head"><h2><Target size={18} />今日练习</h2>
        <button onClick={editGoal} aria-label="设置每日目标">目标 {goal} 分钟 <Pencil size={14}/></button>
      </div>
      <div className="pc-meter">
        <GoalDial ms={current.ms} goal={goal} />
        <div>
          <strong>{practiceDuration(current.ms)}</strong>
          <p>{current.ms >= target ? "已达成今日目标" : current.ms ?
            "还差 " + practiceDuration(target - current.ms) : "今天从一小节开始"}</p>
        </div>
      </div>
      <div className="pc-streak"><Flame size={16} />连续练习 {streak} 天
        <span>今天 {current.count} 次</span></div>
    </div>
    <div className="pc-trend">
      <div className="pc-head">
        <h2>练习趋势</h2>
        <div className="pc-switch" role="group" aria-label="趋势区间">
          {[7, 30].map(n => <button key={n} aria-pressed={range === n} onClick={() => setRange(n)}>近 {n} 天</button>)}
        </div>
      </div>
      <div className="pc-trend-totals">
        <strong>{practiceDuration(total)}</strong>
        <span>练习 {activeDays} 天</span>
        <span>达标 {series.filter(p => p.ms >= target).length} 天</span>
      </div>
      <div className="pc-chart-frame" ref={chart}>
        <div className="pc-chart" data-range={range}>
          <span className="pc-goal-line" style={{ bottom: target / peak * 100 + "%" }} aria-hidden />
          {series.map(({ day, ms, count }, index) => {
            const info = day + " · " + count + " 次 · " + practiceDuration(ms);
            return <button key={day} aria-label={info} title={info}
              aria-pressed={day === selectedDay} data-hit={ms >= target} onClick={() => selectDay(day)}>
              <span className="pc-height" style={{ height: ms / peak * 100 + "%", minHeight: ms ? 4 : 2 }}>
                {range === 7 && ms > 0 && <b>{ms < 60000 ? "＜1" : Math.floor(ms / 60000)}</b>}
              </span>
              {(range === 7 || index % 5 === 0 || today === day) &&
                <span className="pc-day">{day === today ? "今天" : shortDay(day)}</span>}
            </button>;
          })}
        </div>
      </div>
      <p className="pc-chart-key"><i/> 达标 <i/> 未达标 <span>单位为分钟，点日期查看记录</span>
        {range === 30 && <small>左右滑动查看更多日期</small>}
      </p>
    </div>
  </section>;
}
