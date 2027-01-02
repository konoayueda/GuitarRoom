"use client";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Printer,
  Type,
  ScanLine,
  Play,
  Square,
  Repeat2,
  ArrowDown,
  Pause,
  Check,
  Hand,
  Music2,
  Mic,
  ChartNoAxesColumnIncreasing,
  Undo2,
} from "lucide-react";
import { Choice } from "./room-controls";
import ArrangementPreview from "./arrangement-preview";
import ScorePrint from "./score-print";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import LyricFontSizeControl from "./lyric-font-size-control";
import { useGuidedPlayer } from "@/hooks/use-guided-player";
import { recordPractice, useScrollTimer } from "@/hooks/use-practice-log";
import { playbackLog } from "@/lib/practice-log";
import ChordCoach from "./chord-coach";
import RightHandGuide from "./right-hand-guide";
import RhythmRoom from "./rhythm-room";
import ListeningRoom from "./listening-room";
import type { RhythmPattern } from "@/lib/rhythm-pattern";
import TrainingRoom, { TrainingStrip } from "./training-room";
import { saveRecord, type TrainingRecord, type Rating } from "@/lib/training-journal";
import PracticeSegments from "./practice-segments";
import type { CountInBars } from "@/lib/count-in";
import {
  matchingSegment,
  practiceExample,
  type PracticeSegment,
  type PracticeSpan,
  type SaveSegments,
} from "@/lib/practice-segments";
import {
  arrangementSchema,
  arrangementProblems,
  listBars,
  type Arrangement,
} from "@/lib/arrangement";
import { initialArrangementForScore } from "@/lib/score-key";
import { createReadingScroll } from "@/lib/arrangement-scroll";
import { rememberPractice, type PracticePosition } from "@/lib/practice-position";
import type { Score } from "@/lib/models";
import { toast } from "sonner";
export default function ArrangementReader({
  score,
  resume,
  onRecognize,
  onSaveSegments,
  draft,
  active,
  onEdit,
  stopPlayback,
  onPlay,
}: {
  score: Score;
  resume?: PracticePosition;
  onRecognize: () => void;
  onSaveSegments: SaveSegments;
  draft?: Arrangement;
  active: boolean;
  onEdit: () => void;
  stopPlayback: boolean;
  onPlay: () => void;
}) {
  const pageId = score.pages[0].id;
  const [printing, setPrinting] = useState(false);
  const demoId = score.demoId ?? score.pages[0]?.demo;
  const example = !draft && !score.arrangement && demoId !== undefined;
  const value = useMemo(() => draft ?? score.arrangement ??
    (demoId === undefined ? initialArrangementForScore(score.key) :
      practiceExample(demoId, pageId)),
    [draft, score.arrangement, score.key, demoId, pageId]);
  const restored = !draft && resume?.mode === "read" ? resume : undefined;
  const [preferredId, setPreferredId] = useState(restored?.segmentId);
  const [part, setPart] = useState<"both" | "guitar" | "vocal">(restored?.part ?? "both");
  const [zoom, setZoom] = useState("100"),
    [loop, setLoop] = useState(restored?.loop ?? false),
    [rate, setRate] = useState(restored?.rate ?? 1),
    [countIn, setCountIn] = useState<CountInBars>(restored?.countIn ?? 1),
    [scrolling, setScrolling] = useState(false);
  const [selection, setSelection] = useState(
    restored?.from && restored.to ? { from: restored.from, to: restored.to } : undefined,
  );
  const [choosingEnd, setChoosingEnd] = useState(false);
  const bars = useMemo(() => listBars(value), [value]);
  const count = bars.length;
  const start = bars.findIndex(b => b.bar.id === selection?.from);
  const end = bars.findIndex(b => b.bar.id === selection?.to);
  const range = start >= 0 && end >= start ? selection : undefined;
  function selectBar(id: string) {
    if (!range || !choosingEnd) {
      setSelection({ from: id, to: id });
      setChoosingEnd(true);
      setLoop(true);
    } else {
      setSelection(bars.findIndex(b => b.bar.id === id) < start
        ? { from: id, to: range.from } : { from: range.from, to: id });
      setChoosingEnd(false);
    }
  }
  const [lyricFontOverride, setLyricFontOverride] = useState<{
    scoreId: string;
    size?: number;
  }>({ scoreId: score.id });
  if (lyricFontOverride.scoreId !== score.id)
    setLyricFontOverride({ scoreId: score.id });
  const readingLyricFontSize =
    lyricFontOverride.scoreId === score.id ? lyricFontOverride.size : undefined;
  const area = useRef<HTMLDivElement>(null);
  const [trainingOpen, setTrainingOpen] = useState(false);
  const [rightHand, setRightHand] = useState(false);
  const [listening, setListening] = useState<"tuner" | "score">();
  const [rhythm, setRhythm] = useState<{ pattern?: RhythmPattern }>();
  const [lastRun, setLastRun] = useState<TrainingRecord>();
  function recordRun(record: TrainingRecord) {
    if (!saveRecord(score.id, record)) toast.warning("浏览器无法保存，记录仅在本次打开期间保留。");
    setLastRun(record);
  }
  function rateRun(record: TrainingRecord, rating: Rating) {
    const updated = { ...record, rating };
    if (!saveRecord(score.id, updated)) toast.warning("浏览器无法保存本次自评。");
    setLastRun(last => last?.id === record.id ? updated : last);
  }
  const rangeName = range ? "第 " + (start + 1) + (start === end ? "" : "–" + (end + 1)) + " 小节" : "整曲";
  const guide = useGuidedPlayer({
    value, capo: score.capo, active, range, loop, stopPlayback,
    analyzing: trainingOpen, rightHand, onRecord: recordRun,
    settings: { part, rate, countIn },
    locateBar,
    onPlayback(stats) {
      recordPractice(score.id, playbackLog(rangeName, stats));
    },
    onStart() {
      setLastRun(undefined);
      setScrolling(false);
      setChoosingEnd(false);
      onPlay();
    },
  });
  const { player, drill, current } = guide;
  const invalid = useMemo(() =>
    arrangementProblems(value).length > 0 ||
    !arrangementSchema.safeParse(value).success, [value]);
  const coachVisible = active && !invalid && (guide.show || rightHand);
  function openRhythm(pattern?: RhythmPattern) {
    if (player.playing) return;
    setScrolling(false);
    setTrainingOpen(false);
    setRhythm({ pattern });
  }
  const span = useMemo<PracticeSpan | undefined>(() =>
    !draft && !invalid && range
      ? { mode: "read", ...range, example, loop, rate, part, countIn }
      : undefined,
    [draft, invalid, range, example, loop, rate, part, countIn]);
  const hint = draft ? "请先保存编排，再使用练习段。"
    : invalid ? "请先在写谱中检查小节时值。"
    : !range ? "点选小节编号设置练习范围，再保存练习段。" : undefined;
  function locateBar(id: string) {
    area.current?.querySelector(`[data-score-bar-header="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: "start", inline: "nearest" });
  }
  function apply(segment: PracticeSegment) {
    if (segment.mode !== "read" || draft || player.playing) return;
    const first = bars.findIndex(b => b.bar.id === segment.from);
    const last = bars.findIndex(b => b.bar.id === segment.to);
    if (segment.example !== example || first < 0 || last < first) {
      toast.error("练习段对应的小节已变动，请重新选择范围。");
      return;
    }
    setScrolling(false);
    setChoosingEnd(false);
    setSelection({ from: segment.from, to: segment.to });
    setPreferredId(segment.id);
    setRate(segment.rate);
    setPart(segment.part);
    setLoop(segment.loop);
    setCountIn(segment.countIn);
    requestAnimationFrame(() => locateBar(segment.from));
  }
  if (!active && scrolling) setScrolling(false);
  useEffect(() => {
    if (active && guide.practicing && !draft && !drill) {
      const segmentId = matchingSegment(score, span, preferredId)?.id;
      rememberPractice(score, {
        mode: "read", ...range, rate, loop, part, example, countIn, segmentId,
      });
    }
  }, [active, guide.practicing, score, draft, drill, example, range, rate, loop, part, countIn, span, preferredId]);
  const stop = player.stop;
  const escape = useEffectEvent(() => {
    if (trainingOpen || rhythm || listening || printing) return;
    guide.stopHere();
    guide.panel.setExpanded(false);
  });
  useEffect(() => {
    if (!active) return;
    const pause = () => { setScrolling(false); stop(); };
    const visibility = () => { if (document.hidden) pause(); };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) escape();
    };
    window.addEventListener("blur", pause);
    window.addEventListener("pagehide", pause);
    window.addEventListener("keydown", key);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", pause);
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("keydown", key);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [active, stop]);
  const timer = useScrollTimer(score.id, active && scrolling && !player.playing, "编排自动滚动");
  useEffect(() => {
    if (!active || !scrolling || player.playing || !area.current) return;
    const advance = createReadingScroll(area.current);
    let frame = 0,
      last = performance.now();
    const tick = (now: number) => {
      timer.advance(now - last);
      if (advance(now - last)) {
        setScrolling(false);
        return;
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, scrolling, player.playing, timer]);
  const lyricSize = bars.some(({bar}) => bar.lyrics?.length) && (
    <LyricFontSizeControl
      value={readingLyricFontSize ?? value.lyricFontSize}
      onChange={(size) => setLyricFontOverride({ scoreId: score.id, size })}
      title="仅调整本次跟练的歌词显示。可在写谱时保存默认字号。"
    />
  );
  return (
    <div className="arrangement-reading-workspace" data-drill={!!drill}>
      {printing && active && <ScorePrint arrangement={value} title={score.title}
        capo={score.capo} onClose={() => setPrinting(false)} />}
      {count > 0 && <div className="arrangement-reading-toolbar">
        <div className="arrangement-reading-status">
          <BookOpen size={18} />
          <strong>{example ? "示范编排" : "编排跟练"}</strong>
          <span>{count} 小节</span>
          <span className={draft ? "unsaved-label" : "saved-label"}>
            {draft ? (
              "未保存预览"
            ) : example ? "预览" : score.arrangement ? (
              <>
                <Check size={13} />
                已保存
              </>
            ) : (
              "尚未编排"
            )}
          </span>
          {!drill && <PracticeSegments
            score={score}
            mode="read"
            preferredId={preferredId}
            span={span}
            onOpen={() => setScrolling(false)}
            onApply={apply}
            onSave={onSaveSegments}
            disabled={player.playing || !!draft}
            hint={hint}
          />}
          {!invalid && <button className="coach-toggle" type="button"
            aria-pressed={!rightHand && guide.show} aria-label="换指指导" onClick={() => {
              if (!rightHand || !guide.show) guide.toggle();
              if (rightHand) guide.panel.setExpanded(true);
              setRightHand(false);
            }}>
            <Hand size={15} />换指<span>指导</span>
          </button>}
          {!invalid && <button className="coach-toggle rh-toggle" type="button"
            aria-pressed={rightHand} aria-label="右手节奏" onClick={() => {
              setRightHand(!rightHand);
              guide.panel.setExpanded(!rightHand);
            }}>
            <Music2 size={15} />右手<span>节奏</span>
          </button>}
          {!invalid && <button type="button" className="train-open" aria-label="智能训练"
            aria-haspopup="dialog" disabled={player.playing}
            onClick={() => { setScrolling(false); setTrainingOpen(true); }}>
            <ChartNoAxesColumnIncreasing size={16}/><span>智能</span>训练
          </button>}
          {!invalid && <button type="button" className="listen-open" aria-label="演奏评分"
            aria-haspopup="dialog" disabled={player.playing}
            onClick={() => { setScrolling(false); onPlay(); setListening("score"); }}>
            <Mic size={15}/><span>演奏</span>评分
          </button>}
        </div>
        <div className="tool-group">
          <Choice
            label="编排阅读试听声部"
            value={current.part}
            disabled={player.playing}
            onChange={(v) => drill ? guide.adjustDrill({ part: v as typeof part }) : setPart(v as typeof part)}
            options={[
              { value: "both", label: "吉他 + 唱音" },
              { value: "guitar", label: "吉他" },
              { value: "vocal", label: "唱音旋律" },
            ]}
          />
          <Choice
            label="编排阅读缩放"
            value={zoom}
            onChange={setZoom}
            options={["75", "100", "125", "150"].map((v) => ({
              value: v,
              label: v === "100" ? "适合宽度" : v + "%",
            }))}
          />
          {lyricSize}
          {lyricSize && <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="icon-button lyric-size-trigger" aria-label="调整歌词字号">
                <Type size={17}/>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="reading-size-popover">{lyricSize}</PopoverContent>
          </Popover>}
          {!invalid && <button type="button" className="icon-button print-score-trigger"
            title="打印与导出 PDF、PNG" aria-label="打印与导出 PDF、PNG"
            disabled={player.playing} onClick={() => { setScrolling(false); setPrinting(true); }}>
            <Printer size={17} />
          </button>}
        </div>
      </div>}
      {trainingOpen && active && !invalid && <TrainingRoom
        scoreId={score.id} title={score.title} bpm={value.bpm} meter={value.meter}
        scope={rangeName +
          (current.part === "vocal" ? " · 当前仅播放唱音" : "")}
        pairs={guide.trainingPairs} initialKey={drill?.info.key} initialTempo={drill?.tempo}
        rate={rateRun} close={() => setTrainingOpen(false)}
        preview={pair => { setTrainingOpen(false); setRightHand(false); guide.previewPair(pair); }}
        start={(pair, tempo) => { setTrainingOpen(false); setRightHand(false); guide.train(pair, tempo); }}
      />}
      {listening && active && <ListeningRoom close={() => setListening(undefined)}
        piece={listening === "score" ? {
          scoreId: score.id, capo: score.capo, plan: guide.assessment.plan,
          music: value, bpm: guide.assessment.bpm, countIn: current.countIn,
          label: drill ? drill.info.from + " → " + drill.info.to + " · 换指专项" : rangeName,
        } : undefined}/>}
      {rhythm && active && <RhythmRoom scoreId={score.id} music={value} capo={score.capo}
        initialPattern={rhythm.pattern} initialChord={guide.panel.cue.current?.chord}
        initialCountIn={current.countIn} stopPlayback={stopPlayback} onPlay={onPlay}
        close={() => setRhythm(undefined)}
      />}
      {draft && (
        <div className="arrangement-reading-draft">
          正在预览未保存的修改。请在「写谱」中保存编排，以便下次继续练习。
        </div>
      )}
      <div className="guided-reading" data-expanded={coachVisible && guide.expanded}>
      <div className="arrangement-reading-scroll" ref={area}>
        {count ? (
          <div
            className="arrangement-reading-paper"
            style={{ width: zoom + "%" }}
          >
            {active && <ArrangementPreview
              arrangement={value}
              title={score.title}
              capo={score.capo}
              position={player.position}
              lyricFontSize={readingLyricFontSize}
              practice={{
                from: !drill && range ? start + 1 : 0,
                to: !drill && range ? end + 1 : 0,
                disabled: player.playing || !!drill,
                select: selectBar,
                onChord: !invalid && !drill ? guide.inspect : undefined,
                currentChord: coachVisible ? guide.currentChord : undefined,
                nextChord: coachVisible ? guide.nextChord : undefined,
              }}
            />}
          </div>
        ) : (
          <div className="empty-state">
            <BookOpen size={36} />
            <h3>先为这份原谱添加可试听的音符</h3>
            <p>框选一行六线谱，核对品位与拍点后加入编排。也可以直接写谱。</p>
            <div className="practice-empty-actions">
              <button className="button primary" onClick={onRecognize}>
                <ScanLine size={16} />框选识别
              </button>
              <button className="button secondary-button" onClick={onEdit}>
                手动写谱
              </button>
              <button className="button secondary-button" onClick={() => openRhythm()}>
                <Music2 size={16}/>节奏型训练
              </button>
              <button className="button secondary-button" onClick={() => { onPlay(); setListening("tuner"); }}>
                <Mic size={16}/>调音器
              </button>
            </div>
          </div>
        )}
      </div>
      {coachVisible && (rightHand ?
        <RightHandGuide {...guide.right} meter={value.meter} playing={player.playing}
          counting={!!player.counting} expanded={guide.expanded} setExpanded={guide.panel.setExpanded}
          drill={!!drill} muted={current.part === "vocal"} open={openRhythm}/>
        : <ChordCoach {...guide.panel} />)}
      </div>
      {drill && <TrainingStrip stats={player.training} tempo={drill.tempo}
        playing={player.playing} last={lastRun} rate={rateRun}/>}
      {count > 0 && <div className="arrangement-reading-transport">
        {player.counting && (
          <div className="count-in-display" data-count-in={player.counting.remaining}
            role="timer" aria-label="剩余预备拍">
            <strong>{player.counting.remaining}</strong>
            <div>
              <span>预备拍 · 第 {player.counting.bar}/{current.countIn} 小节</span>
              <div className="count-in-beats" aria-hidden="true">
                {Array.from({ length: player.counting.beatsPerBar }, (_, index) => (
                  <i key={index}
                    data-accent={index === 0 || (value.meter === "6/8" && index === 3)}
                    data-current={index + 1 === player.counting?.beat}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
        <button
          className="button primary practice-main-button"
          disabled={!player.playing && (!count || invalid)}
          onClick={() => player.playing ? guide.stopHere() : guide.start()}
        >
          {player.playing ? <Square size={15} /> : <Play size={15} />}{" "}
          {player.counting ? "取消预备拍" : drill ? (player.playing ? "停止专项" : "开始专项")
            : player.playing ? "停止跟练" : "开始跟练"}
        </button>
        {drill ? <button type="button" className="button secondary-button"
          onClick={guide.leaveDrill}><Undo2 size={15} />返回跟练</button> : <>
        <button
          className={"button " + (loop ? "primary" : "secondary-button")}
          aria-pressed={loop}
          disabled={player.playing}
          onClick={() => setLoop((v) => !v)}
        >
          <Repeat2 size={15} />
          循环
        </button>
        <button type="button" className="button secondary-button"
          disabled={player.playing}
          aria-pressed={!!range}
          onClick={() => {
            setChoosingEnd(false);
            if (range) setSelection(undefined);
            else {
              setSelection({ from: bars[0].bar.id, to: bars[Math.min(count-1,1)].bar.id });
              setLoop(true);
            }
          }}
        >
          {range ? "改练整曲" : "选择小节"}
        </button>
        {range && <div className="practice-span">
          <Choice label="跟练起始小节" disabled={player.playing}
            value={range.from}
            options={bars.map(b => ({ value: b.bar.id, label: "A · " + b.number }))}
            onChange={from => {
              setSelection({ from, to: bars.findIndex(b => b.bar.id === from) > end ? from : range.to });
              setChoosingEnd(false);
            }}
          />
          <span>—</span>
          <Choice label="跟练结束小节" disabled={player.playing}
            value={range.to}
            options={bars.slice(start).map(b => ({ value: b.bar.id, label: "B · " + b.number }))}
            onChange={to => { setSelection({ from: range.from, to }); setChoosingEnd(false); }}
          />
        </div>}
        </>}
        {drill?.tempo ? <button type="button" disabled={player.playing}
          className="button secondary-button train-tempo" onClick={() => setTrainingOpen(true)}>
          渐进 {guide.bpm} / {drill.tempo.targetBpm} BPM
        </button> : <div className="practice-rate">
          <Choice label="跟练速度" value={String(current.rate)} disabled={player.playing}
            onChange={v => drill ? guide.adjustDrill({ rate: Number(v) }) : setRate(Number(v))}
            options={[{value:"0.5",label:"0.5×"},{value:"0.75",label:"0.75×"},{value:"1",label:"原速"}]}
          />
          <strong>{guide.bpm} BPM</strong>
        </div>}
        <Choice
          className="practice-count-in"
          label="预备拍"
          value={String(current.countIn)}
          disabled={player.playing}
          onChange={v => drill ? guide.adjustDrill({ countIn: Number(v) as CountInBars }) : setCountIn(Number(v) as CountInBars)}
          options={[
            { value: "0", label: "关闭预备拍" },
            { value: "1", label: "预备 1 小节" },
            { value: "2", label: "预备 2 小节" },
          ]}
        />
        {!drill && <button
          className="button secondary-button"
          disabled={!count || player.playing}
          aria-pressed={scrolling && active}
          onClick={() => setScrolling((v) => !v)}
        >
          {scrolling ? <Pause size={15} /> : <ArrowDown size={15} />}自动滚动
        </button>}
        {invalid && count > 0 && <span>请先在编辑页补齐小节时值。</span>}
        {!invalid && <span className="practice-instruction">
          {player.counting ? "听到预备拍后进入 · Esc 取消"
            : drill ? "仅循环这两处和弦 · 返回后恢复原选段和速度"
            : player.playing ? "按谱面段落反复" : range && choosingEnd
            ? "再点小节编号设置终点" : range
              ? "第 " + (start + 1) + "–" + (end + 1) + " 小节 · 保留段落反复"
              : "点两个小节编号，设为练习段"}
        </span>}
      </div>}
    </div>
  );
}
