"use client";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent,
} from "react";
import { Music2 } from "lucide-react";
import { isLinkedTechnique, techniqueLegend, techniqueMarks, techniqueNames, toneNames } from "@/lib/guitar-expression";
import {
  barTicks,
  barGridPoints,
  beatLabel,
  durationLabel,
  eventAttacks,
  writtenNotes,
  tieCandidate,
  type Arrangement,
  type ArrangementBar,
} from "@/lib/arrangement";
import { tieRibbonPath } from "@/lib/tie-engraving";
import { engraveScore } from "@/lib/score-engraving";
import { barRhythm, rhythmShape } from "@/lib/notation";
import {
  scoreSpacing,
  minimumEditorMeasureWidth,
  type SpacingSpan,
} from "@/lib/score-spacing";
import type { TickSpan } from "@/lib/score-editing";
import { resolveLyricFontSize } from "@/lib/lyric-style";
import RhythmNotation from "./rhythm-notation";
import VocalNotation, { vocalLaneHeight, vocalTieY } from "./vocal-notation";
import {
  lyricLineCount,
  writtenVocalNotes,
  lyricVocalNote,
} from "@/lib/vocal-score";
import ScoreChordDiagram from "./score-chord-diagram";
import ScoreStaffStart, { SCORE_STAFF_START_WIDTH } from "./score-staff-start";
import ScoreSymbolHelp from "./score-symbol-help";
import ScoreLyrics, {
  scoreLyricsRowHeights,
  scoreLyricsRowInsets,
  scoreLyricsHorizontalBounds,
  scoreLyricsHitRanges,
  type LyricExtension,
} from "./score-lyrics";
import { symbolHelp, noteHelp, rhythmExplanation } from "@/lib/score-symbols";
import type { PlaybackPosition } from "./arrangement-player";

export type ScoreSelection = {
  barId: string;
  eventId: string;
  tick?: number;
  stringIndex?: number;
};
export type ScoreContextTarget =
  | {
      kind: "guitar";
      selection: ScoreSelection;
      sourceSelection?: ScoreSelection;
    }
  | { kind: "chord"; selection: ScoreSelection }
  | { kind: "vocal"; barId: string; tick: number }
  | { kind: "lyrics"; barId: string; tick: number; verse: number }
  | { kind: "bar" | "score"; barId: string };

export type ScoreEditing = {
  onContextMenu?: (target: ScoreContextTarget) => void;
  onChordAdd?: (selection: ScoreSelection) => void;
  gridStep: number;
  selected: ScoreSelection;
  locked: boolean;
  onSelect: (selection: ScoreSelection, extend?: boolean) => void;
  range?: TickSpan;
  onKey: (event: KeyboardEvent<SVGGElement>, selection: ScoreSelection) => void;
  sectionHeading: (sectionId: string, index: number) => ReactNode;
  sectionEnd: (sectionId: string) => ReactNode;
  barTools: (barId: string) => ReactNode;
  inspector: (barId: string) => ReactNode;
  onLyricChange: (
    barId: string,
    tick: number,
    verse: number,
    text: string,
  ) => void;
  onLyricBegin: (barId: string, tick: number, verse: number) => void;
  onLyricEnd?: () => void;
  onLyricHistory?: (command: "undo" | "redo") => void;
  lyricSelected?: { barId: string; tick: number; verse: number };
  onLyricSelect: (barId: string, tick: number, verse: number) => void;
  onLyricMove: (
    barId: string,
    verse: number,
    tick: number,
    absolute: number,
  ) => void;
  lyricActive?: boolean;
  lyricMode?: "time" | "layout";
  onLyricLayout?: (
    barId: string,
    verse: number,
    tick: number,
    offsetX: number,
    offsetY: number,
  ) => void;
  vocalActive?: boolean;
  vocalSelected?: { barId: string; tick: number };
  onVocalSelect: (barId: string, tick: number) => void;
  onVocalKey: (
    event: KeyboardEvent<SVGGElement>,
    barId: string,
    tick: number,
  ) => void;
};
export type PrintSystem = {
  sectionIndex: number;
  firstBar: number;
  lastBar: number;
  width: number;
  height: number;
  content: ReactNode;
};

export default function ArrangementPreview({
  arrangement: sourceArrangement,
  title,
  capo,
  position,
  onSelect,
  practice,
  editing,
  lyricFontSize: displayLyricFontSize,
  printLayout,
}: {
  arrangement: Arrangement;
  title: string;
  capo: number;
  position?: PlaybackPosition | null;
  onSelect?: (barId: string, eventId: string) => void;
  practice?: {
    from: number;
    to: number;
    disabled: boolean;
    select: (barId: string) => void;
    onChord?: (eventId: string) => void;
    currentChord?: string;
    nextChord?: string;
  };
  editing?: ScoreEditing;
  lyricFontSize?: number;
  printLayout?: {
    width: number;
    sectionId?: string;
    vocals: boolean;
    render: (systems: PrintSystem[]) => ReactNode;
  };
}) {
  const lyricFontSize = resolveLyricFontSize(
    displayLyricFontSize ?? sourceArrangement.lyricFontSize,
  );
  const { arrangement, origins, continuations } = useMemo(
    () => engraveScore(sourceArrangement),
    [sourceArrangement],
  );
  const sourceSelection = (selection: ScoreSelection): ScoreSelection =>
    origins.get(
      selection.eventId + ":" + selection.tick + ":" + selection.stringIndex,
    ) ?? selection;
  const root = useRef<HTMLDivElement>(null);
  const clickingCell = useRef(false);
  const [measuredWidth, setAvailableWidth] = useState(0);
  const availableWidth = printLayout?.width ?? (measuredWidth || 960);
  const initialBar = useRef(practice?.from);
  useEffect(() => {
    const host = root.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0)
        setAvailableWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  // Wait for the measured layout. A wide provisional row can be split into
  // multiple systems on a narrow screen, moving the selected bar vertically.
  useEffect(() => {
    if (!measuredWidth || !initialBar.current) return;
    const header = root.current?.querySelectorAll("[data-score-bar-header]")[initialBar.current - 1];
    if (initialBar.current > 1)
      header?.scrollIntoView({ block: "start", inline: "nearest" });
    initialBar.current = undefined;
  }, [measuredWidth]);
  const soundingBar = position?.event.bar.bar.id;
  const coach = !editing && practice?.onChord;
  const diagramDisabled = editing?.locked ?? (coach ? practice?.disabled : undefined);
  useEffect(() => {
    if (soundingBar && root.current?.getClientRects().length)
      root.current
        .querySelector(`[data-preview-bar="${CSS.escape(soundingBar)}"]`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [soundingBar]);
  const limit = barTicks(arrangement.meter);
  const written = writtenNotes(arrangement);
  const vocals = writtenVocalNotes(arrangement);
  const lines = lyricLineCount(arrangement);
  const showVocal = !!editing || (vocals.length > 0 && printLayout?.vocals !== false);
  const incoming = new Map<string, string>();
  const outgoing = new Map<string, string>();
  for (const n of written) {
    if (n.tieToNext) {
      const target = tieCandidate(written, n);
      if (target) {
        outgoing.set(
          n.eventId + ":" + n.offsetTick + ":" + n.stringIndex,
          target.barId,
        );
        incoming.set(
          target.eventId + ":" + target.offsetTick + ":" + target.stringIndex,
          n.barId,
        );
      }
    }
  }
  // Widen the shared musical layout for large lyrics rather than moving words
  // off their onsets or allowing adjacent syllables to overlap.
  const sectionWidths = new Map(
    (editing ? sourceArrangement : arrangement).sections.map((section) => [
      section.id,
      Math.ceil(
        Math.max(
          editing ? 480 : 336,
          ...section.bars.map((bar) => {
            const ticks = Math.max(
              limit,
              bar.events.reduce((n, event) => n + event.durationTicks, 0),
            );
            if (editing) {
              let offset = 0;
              const guitarOnsets = bar.events.flatMap((event) => {
                const start = offset;
                offset += event.durationTicks;
                return eventAttacks(event, sourceArrangement.pattern).map(
                  (note) => start + note.offsetTick,
                );
              });
              return minimumEditorMeasureWidth(
                [guitarOnsets, (bar.vocalNotes ?? []).map((note) => note.tick)],
                ticks,
              );
            }
            return (
              (barGridPoints(bar, 12, ticks, arrangement.pattern).length - 1) *
                34 +
              42
            );
          }),
        ) *
          (section.bars.some((bar) => bar.lyrics?.length)
            ? Math.max(1, (lyricFontSize + 8) / 34)
            : 1),
      ),
    ]),
  );
  const rowGap = editing ? 22 : 20,
    staffBottom = 54 + 5 * rowGap;
  const barNumbers = new Map(
    arrangement.sections
      .flatMap((s) => s.bars)
      .map((bar, i) => [bar.id, i + 1]),
  );
  const lyricExtensions = new Map<string, LyricExtension[]>();
  const orderedBars = arrangement.sections.flatMap((section) => section.bars);
  const allLyrics = orderedBars.flatMap((bar, index) =>
    (bar.lyrics ?? []).map((lyric) => ({
      bar,
      lyric,
      startTick: index * limit + lyric.tick,
    })),
  );
  for (const { bar, lyric, startTick } of allLyrics) {
    if (!lyric.endVocalNoteId || !lyricVocalNote(arrangement, bar.id, lyric))
      continue;
    const endNote = vocals.find((note) => note.id === lyric.endVocalNoteId);
    if (!endNote || endNote.startTick <= startTick) continue;
    const nextWord = allLyrics.find(
      (item) =>
        item.lyric.verse === lyric.verse &&
        item.startTick > startTick &&
        item.startTick <= endNote.startTick,
    );
    const endTick = nextWord ? nextWord.startTick : endNote.startTick;
    for (
      let i = Math.floor(startTick / limit);
      i <= Math.floor(endTick / limit);
      i++
    ) {
      const currentBar = orderedBars[i];
      if (!currentBar) continue;
      const start = i === Math.floor(startTick / limit);
      const segment: LyricExtension = {
        verse: lyric.verse,
        offsetY: lyric.offsetY,
        ...(start
          ? { startTick: lyric.tick, text: lyric.text, offsetX: lyric.offsetX }
          : {}),
        ...(i === Math.floor(endTick / limit)
          ? { endTick: endTick % limit }
          : {}),
      };
      lyricExtensions.set(currentBar.id, [
        ...(lyricExtensions.get(currentBar.id) ?? []),
        segment,
      ]);
    }
  }
  // Print the same SVGs as the reader. Pagination uses their exact view boxes
  // before rendering, independent of window size or browser print scaling.
  const printSystems: PrintSystem[] = [];
  const preview = (
    <div
      className={"tab-preview " + (editing ? "editable-score" : "")}
      ref={root}
      aria-label={editing ? "可视化编排谱面" : "编排阅读谱面"}
    >
      <header className="tab-preview-heading">
        <span className="eyebrow">
          {editing ? "SCORE EDITOR" : "ARRANGEMENT SCORE"}
        </span>
        <h2>{title}</h2>
        <div className="tab-preview-meta">
          <span>{arrangement.meter}</span>
          <span>♩ = {arrangement.bpm || "—"}</span>
          <span>{toneNames[arrangement.tone ?? "steel"]}</span>
          <span>Capo {capo}</span>
          {showVocal && <span>唱音 1 = {arrangement.vocalKey ?? "C"}</span>}
        </div>
        <p>
          {editing
            ? "点击定位 · 吉他与唱音分别写谱 · 歌词可关联唱音或独立起唱 · 时间与排版分开调整"
            : "× 按和弦拨弦 · 数字指定品位（相对变调夹）· " +
              (coach && !practice?.disabled ? "点和弦图查看换指" : "悬停查看符号说明")}
        </p>
      </header>
      {!arrangement.sections.length ? (
        <div className="tab-preview-empty">
          <Music2 size={28} />
          <h3>让想练的片段，落在谱上</h3>
          <p>添加小节后，和弦与节奏会实时显示在这里。</p>
        </div>
      ) : (
        arrangement.sections.map((section, si) => {
          if (printLayout?.sectionId && printLayout.sectionId !== section.id) return null;
          const minimumWidth = sectionWidths.get(section.id)!;
          const usableWidth = Math.max(
            0,
            availableWidth - SCORE_STAFF_START_WIDTH,
          );
          const columns = Math.max(
            1,
            Math.min(4, Math.floor(usableWidth / minimumWidth)),
          );
          const measureWidth = Math.max(minimumWidth, usableWidth / columns);
          const layouts = section.bars.map((bar) =>
            layoutBar(bar, measureWidth, limit, arrangement, editing),
          );
          // A common harmony band keeps neighboring staves level, including dense changes.
          const chordSpace = Math.max(0,
            Math.max(...layouts.map((layout) => layout.chordRows)) * 104 - 20);
          const systems = Array.from(
            { length: Math.ceil(section.bars.length / columns) },
            (_, row) => section.bars.slice(row * columns, (row + 1) * columns),
          );
          return (
            <section className="tab-preview-section" key={section.id}>
              {editing ? (
                editing.sectionHeading(section.id, si)
              ) : (
                <div className="tab-preview-section-heading">
                  <h3>
                    <span>{String.fromCharCode(65 + si)}</span>
                    {section.label || "未命名段落"}
                  </h3>
                  <span>播放 {section.repeat} 遍</span>
                </div>
              )}
              <div className="tab-score-systems">
                {systems.map((system, systemIndex) => {
                  const firstIndex = systemIndex * columns;
                  const systemLayouts = layouts.slice(
                    firstIndex,
                    firstIndex + system.length,
                  );
                  const upperOctaves = Math.max(
                    0,
                    ...system.flatMap((bar) =>
                      (bar.vocalNotes ?? []).map((note) => note.octave),
                    ),
                  );
                  const vocalTop =
                    staffBottom +
                    Math.max(...systemLayouts.map((l) => l.rhythm.lanes)) * 44 +
                    (editing ? 38 : 18) +
                    upperOctaves * 7;
                  const vocalHeight = Math.max(...system.map(vocalLaneHeight));
                  const lyricsTop = vocalTop + (showVocal ? vocalHeight : 0);
                  const lyricRows = system.map((bar, i) =>
                    scoreLyricsRowHeights({
                      bar,
                      ...systemLayouts[i],
                      lineCount: lines,
                      fontSize: lyricFontSize,
                    }),
                  );
                  const lyricInsets = system.map((bar, i) =>
                    scoreLyricsRowInsets({
                      bar,
                      ...systemLayouts[i],
                      lineCount: lines,
                      fontSize: lyricFontSize,
                    }),
                  );
                  const rowInsets = Array.from({ length: lines }, (_, verse) =>
                    Math.max(
                      ...lyricInsets.map((insets) => insets[verse] ?? 0),
                    ),
                  );
                  const rowHeights = Array.from(
                    { length: lines },
                    (_, verse) =>
                      rowInsets[verse] +
                      Math.max(
                        ...lyricRows.map(
                          (heights, i) =>
                            (heights[verse] ?? 44) -
                            (lyricInsets[i][verse] ?? 0),
                        ),
                      ),
                  );
                  const showLyrics = editing || system.some(bar =>
                    bar.lyrics?.length || lyricExtensions.has(bar.id));
                  const lyricsHeight = showLyrics
                    ? 10 + rowHeights.reduce((sum, h) => sum + h, 0) : 0;
                  const measuresWidth = measureWidth * system.length;
                  const systemWidth = SCORE_STAFF_START_WIDTH + measuresWidth;
                  const lyricBounds = system.map((bar, i) => {
                    const bounds = scoreLyricsHorizontalBounds(
                      {
                        bar,
                        ...systemLayouts[i],
                        lineCount: lines,
                        fontSize: lyricFontSize,
                      },
                      !!editing,
                    );
                    return {
                      left:
                        SCORE_STAFF_START_WIDTH +
                        i * measureWidth +
                        bounds.left,
                      right:
                        SCORE_STAFF_START_WIDTH +
                        i * measureWidth +
                        bounds.right,
                    };
                  });
                  const systemLyricHitRanges = system.flatMap((bar, i) =>
                    scoreLyricsHitRanges({
                      bar,
                      ...systemLayouts[i],
                      lineCount: lines,
                      fontSize: lyricFontSize,
                    }).map((range) => ({
                      ...range,
                      left: range.left + i * measureWidth,
                      right: range.right + i * measureWidth,
                    })),
                  );
                  const leftPadding = Math.max(
                    0,
                    Math.ceil(8 - Math.min(...lyricBounds.map((b) => b.left))),
                  );
                  const rightPadding = Math.max(
                    0,
                    Math.ceil(
                      Math.max(...lyricBounds.map((b) => b.right)) +
                        8 -
                        systemWidth,
                    ),
                  );
                  const drawingWidth = systemWidth + leftPadding + rightPadding;
                  const firstSystem = (si === 0 || !!printLayout?.sectionId) && systemIndex === 0;
                  // The first TAB bracket extends 82 units below the staff
                  // without a vocal lane. Keep it inside standalone SVGs.
                  const drawingHeight = chordSpace + Math.max(
                    lyricsTop + lyricsHeight + 8,
                    firstSystem && !showVocal ? staffBottom + 84 : 0,
                  );
                  // Fit a normal single bar on a phone. Dense bars can still
                  // scroll locally, and editing retains full-size hit targets.
                  const scale = practice && columns === 1
                    ? Math.max(0.65, Math.min(1, availableWidth / drawingWidth))
                    : 1;
                  const systemIds = new Set(system.map((bar) => bar.id));
                  const content = (
                    <div className="tab-score-system" key={system[0].id}>
                      <div className="tab-system-scroll">
                        <div
                          className="tab-system-headings"
                          style={{
                            width: measuresWidth * scale,
                            marginLeft: (leftPadding + SCORE_STAFF_START_WIDTH) * scale,
                            gridTemplateColumns: `repeat(${system.length}, minmax(0, 1fr))`,
                          }}
                        >
                          {system.map((bar) => (
                            <header
                              key={bar.id}
                              data-score-bar-header={bar.id}
                              onContextMenu={() =>
                                editing?.onContextMenu?.({
                                  kind: "bar",
                                  barId: bar.id,
                                })
                              }
                              className={
                                editing?.selected.barId === bar.id
                                  ? "selected"
                                  : ""
                              }
                            >
                              {practice ? (
                                <button
                                  type="button"
                                  className="practice-bar"
                                  aria-label={"选择跟练第 " + barNumbers.get(bar.id) + " 小节"}
                                  aria-pressed={barNumbers.get(bar.id)! >= practice.from &&
                                    barNumbers.get(bar.id)! <= practice.to}
                                  disabled={practice.disabled}
                                  onClick={() => practice.select(bar.id)}
                                >
                                  {String(barNumbers.get(bar.id)).padStart(2, "0")}
                                  {barNumbers.get(bar.id) === practice.from && <b>A 起点</b>}
                                  {barNumbers.get(bar.id) === practice.to && <b>B 终点</b>}
                                </button>
                              ) : <span>{String(barNumbers.get(bar.id)).padStart(2, "0")}</span>}
                              {editing?.barTools(bar.id)}
                            </header>
                          ))}
                        </div>
                        <svg
                          className="tab-system-svg"
                          width={drawingWidth * scale}
                          viewBox={`${-leftPadding} 0 ${drawingWidth} ${drawingHeight}`}
                          role="group"
                          aria-label={`第 ${barNumbers.get(system[0].id)} 至 ${barNumbers.get(system.at(-1)!.id)} 小节连续谱行`}
                        >
                          <g
                            onContextMenu={() =>
                              editing?.onContextMenu?.({
                                kind: "score",
                                barId: system[0].id,
                              })
                            }
                          >
                            <ScoreStaffStart
                              meter={arrangement.meter}
                              vocalKey={arrangement.vocalKey}
                              staffTop={chordSpace + 54}
                              staffBottom={chordSpace + staffBottom}
                              vocalTop={chordSpace + vocalTop}
                              showVocal={showVocal}
                              firstSystem={firstSystem}
                            />
                          </g>
                          <g
                            transform={`translate(${SCORE_STAFF_START_WIDTH} 0)`}
                          >
                            {system.map((bar, localIndex) => {
                              const bi = firstIndex + localIndex;
                              const barNumber = barNumbers.get(bar.id)!;
                              const {
                                total,
                                points,
                                width,
                                step,
                                x,
                                rhythm,
                                diagrams,
                                tickAt,
                                cellBounds,
                              } = layouts[bi];
                              const active = soundingBar === bar.id;
                              let offset = 0;
                              return (
                                <g
                                  className={
                                    "tab-preview-bar " +
                                    (active ? "sounding " : "") +
                                    (editing?.selected.barId === bar.id
                                      ? "selected "
                                      : "") +
                                    (total !== limit ? "incomplete" : "")
                                  }
                                  key={bar.id}
                                  data-preview-bar={bar.id}
                                  transform={`translate(${localIndex * measureWidth} ${chordSpace})`}
                                  role="group"
                                  aria-label={`第 ${barNumber} 小节，${bar.events.map((e) => `${eventAttacks(e, arrangement.pattern).length ? (e.chord?.name ?? "单音") : "休止"}，${durationLabel(e.durationTicks)}`).join("；")}`}
                                  onContextMenuCapture={(event) => {
                                    if (
                                      !editing?.onContextMenu ||
                                      !(event.target instanceof Element)
                                    )
                                      return;
                                    const target = event.target;
                                    const matrix =
                                      event.currentTarget.getScreenCTM();
                                    if (!matrix) return;
                                    const point = new DOMPoint(
                                      event.clientX,
                                      event.clientY,
                                    ).matrixTransform(matrix.inverse());
                                    const exact = target.closest(
                                      "[data-note-cell], .tab-note",
                                    );
                                    const voice =
                                      target.closest("[data-vocal-lane]");
                                    const lyric = target.closest(
                                      "textarea[data-lyric-cell], [data-lyric-drag], [data-lyric-text], [data-lyric-timeline]",
                                    );
                                    let tick = tickAt(point.x);
                                    if (lyric || point.y >= lyricsTop) {
                                      const key = (
                                        lyric?.getAttribute(
                                          "data-lyric-cell",
                                        ) ??
                                        lyric?.getAttribute("data-lyric-drag")
                                      )?.split(":");
                                      if (key) tick = Number(key.at(-2));
                                      else if (
                                        lyric?.hasAttribute("data-lyric-tick")
                                      )
                                        tick = Number(
                                          lyric.getAttribute("data-lyric-tick"),
                                        );
                                      let verse =
                                        Number(
                                          lyric
                                            ?.closest("[data-lyric-row]")
                                            ?.getAttribute("data-lyric-row") ??
                                            1,
                                        ) - 1;
                                      if (key) verse = Number(key.at(-1));
                                      else if (!lyric) {
                                        let y = lyricsTop + 10;
                                        verse = rowHeights.findIndex(
                                          (height) => (y += height) > point.y,
                                        );
                                        if (verse < 0) verse = lines - 1;
                                      }
                                      editing.onContextMenu({
                                        kind: "lyrics",
                                        barId: bar.id,
                                        tick,
                                        verse,
                                      });
                                    } else if (
                                      voice ||
                                      (showVocal && point.y >= vocalTop)
                                    ) {
                                      const note =
                                        target.closest("[data-vocal-tick]");
                                      if (note)
                                        tick = Number(
                                          note.getAttribute("data-vocal-tick"),
                                        );
                                      editing.onContextMenu({
                                        kind: "vocal",
                                        barId: bar.id,
                                        tick,
                                      });
                                    } else {
                                      const parts = exact
                                        ?.getAttribute("data-note-cell")
                                        ?.split(":");
                                      const stringIndex = parts
                                        ? Number(parts.at(-1))
                                        : exact
                                          ? 6 -
                                            Number(
                                              exact.getAttribute("data-string"),
                                            )
                                          : Math.max(
                                              0,
                                              Math.min(
                                                5,
                                                5 -
                                                  Math.round(
                                                    (point.y - 54) / rowGap,
                                                  ),
                                              ),
                                            );
                                      if (parts) tick = Number(parts.at(-2));
                                      else if (exact)
                                        tick = Number(
                                          exact.getAttribute("data-tick"),
                                        );
                                      const chord = target.closest(
                                        "[data-score-chord-event]",
                                      );
                                      let eventStart = 0;
                                      const selectedEvent = bar.events.find(
                                        (item) => {
                                          const start = eventStart;
                                          eventStart += item.durationTicks;
                                          return chord
                                            ? item.id ===
                                                chord.getAttribute(
                                                  "data-score-chord-event",
                                                )
                                            : tick >= start &&
                                                tick < eventStart;
                                        },
                                      );
                                      if (!selectedEvent) return;
                                      const selection = {
                                        barId: bar.id,
                                        eventId: selectedEvent.id,
                                      };
                                      editing.onContextMenu(
                                        point.y < 40 || chord
                                          ? {
                                              kind: "chord",
                                              selection: chord
                                                ? selection
                                                : {
                                                    ...selection,
                                                    tick:
                                                      tick -
                                                      (eventStart -
                                                        selectedEvent.durationTicks),
                                                  },
                                            }
                                          : {
                                              kind: "guitar",
                                              selection: {
                                                ...selection,
                                                tick:
                                                  tick -
                                                  (eventStart -
                                                    selectedEvent.durationTicks),
                                                stringIndex,
                                              },
                                              sourceSelection: sourceSelection({
                                                ...selection,
                                                tick:
                                                  tick -
                                                  (eventStart -
                                                    selectedEvent.durationTicks),
                                                stringIndex,
                                              }),
                                            },
                                      );
                                    }
                                  }}
                                >
                                  {editing && (
                                    <rect
                                      className="score-context-hit"
                                      x="0"
                                      y={-chordSpace}
                                      width={width}
                                      height={chordSpace + lyricsTop}
                                      fill="transparent"
                                    />
                                  )}
                                  <rect
                                    className="tab-measure-focus"
                                    x={localIndex === 0 ? 26 : 0}
                                    y="34"
                                    width={width - (localIndex === 0 ? 26 : 0)}
                                    height={staffBottom + 32}
                                  />
                                  {total !== limit && (
                                    <text
                                      className="tab-incomplete-label"
                                      x="30"
                                      y="28"
                                    >
                                      {total < limit
                                        ? `待补 ${(limit - total) / 24} 拍`
                                        : `超出 ${(total - limit) / 24} 拍`}
                                    </text>
                                  )}
                                  {total < limit && (
                                    <rect
                                      className="tab-unfilled"
                                      x={x(total)}
                                      y="40"
                                      width={x(limit) - x(total)}
                                      height={staffBottom - 32}
                                    />
                                  )}
                                  {total > limit && (
                                    <rect
                                      className="tab-overflow"
                                      x={x(limit)}
                                      y="40"
                                      width={x(total) - x(limit)}
                                      height={staffBottom - 32}
                                    />
                                  )}
                                  {active && (
                                    <rect
                                      className="tab-playhead"
                                      x={
                                        x(position!.tickInBar) +
                                        (editing ? step / 2 : 0)
                                      }
                                      y="40"
                                      width={3}
                                      height={staffBottom - 32}
                                    />
                                  )}
                                  {editing?.range &&
                                    editing.range.start < barNumber * limit &&
                                    editing.range.end >
                                      (barNumber - 1) * limit && (
                                      <rect
                                        className="gp-range-highlight"
                                        data-selected-range="true"
                                        x={x(
                                          Math.max(
                                            0,
                                            editing.range.start -
                                              (barNumber - 1) * limit,
                                          ),
                                        )}
                                        y="40"
                                        width={
                                          x(
                                            Math.min(
                                              limit,
                                              editing.range.end -
                                                (barNumber - 1) * limit,
                                            ),
                                          ) -
                                          x(
                                            Math.max(
                                              0,
                                              editing.range.start -
                                                (barNumber - 1) * limit,
                                            ),
                                          )
                                        }
                                        height={
                                          staffBottom + rhythm.lanes * 44 - 20
                                        }
                                      />
                                    )}
                                  {[0, 1, 2, 3, 4, 5].map((row) => (
                                    <g key={row}>
                                      {localIndex === 0 && (
                                        <text
                                          x="7"
                                          y={58 + row * rowGap}
                                          className="tab-string-label"
                                          {...symbolHelp(
                                            `第 ${row + 1} 弦`,
                                            row === 0
                                              ? "六线谱最上方是 1 弦，也就是最细的弦。"
                                              : "从上往下数第 " +
                                                  (row + 1) +
                                                  " 条线；最下方是最粗的 6 弦。",
                                            5,
                                          )}
                                        >
                                          {row + 1}
                                        </text>
                                      )}
                                      <line
                                        x1={localIndex === 0 ? 26 : 0}
                                        y1={54 + row * rowGap}
                                        x2={width}
                                        y2={54 + row * rowGap}
                                        className="tab-string"
                                      />
                                    </g>
                                  ))}
                                  {localIndex === 0 && (
                                    <line
                                      x1="26"
                                      y1="54"
                                      x2="26"
                                      y2={staffBottom}
                                      className="tab-barline"
                                      {...symbolHelp(
                                        "小节线",
                                        "分隔相邻小节；每小节的总时值由拍号决定。",
                                        3,
                                      )}
                                    />
                                  )}
                                  <line
                                    x1={width}
                                    y1="54"
                                    x2={width}
                                    y2={staffBottom}
                                    className="tab-barline"
                                    {...symbolHelp(
                                      "小节线",
                                      "分隔相邻小节；每小节的总时值由拍号决定。",
                                      3,
                                    )}
                                  />
                                  <RhythmNotation
                                    rhythm={rhythm}
                                    x={(tick) => x(tick) + step / 2}
                                    staffTop={54}
                                    rowGap={rowGap}
                                    staffStart={localIndex === 0 ? 26 : 0}
                                    staffEnd={width}
                                  />
                                  {editing &&
                                    points.slice(0, -1).map((tick) => (
                                      <text
                                        key={tick}
                                        className="tab-beat"
                                        data-beat-tick={tick}
                                        {...symbolHelp(
                                          "拍位",
                                          beatLabel(tick, arrangement.meter) +
                                            "。" +
                                            (arrangement.meter === "6/8"
                                              ? "八分音符计数 1–6，每三个组成一组。"
                                              : "数字表示拍头，+ 表示半拍，· 表示更细的拍位。"),
                                          5,
                                        )}
                                        textAnchor="middle"
                                        x={x(tick) + step / 2}
                                        y={vocalTop - 15}
                                      >
                                        {arrangement.meter === "6/8"
                                          ? tick % 12 === 0
                                            ? tick / 12 + 1
                                            : "·"
                                          : tick % 24 === 0
                                            ? tick / 24 + 1
                                            : tick % 12 === 0
                                              ? "+"
                                              : "·"}
                                      </text>
                                    ))}
                                  {bar.events.map((event) => {
                                    const start = offset;
                                    offset += event.durationTicks;
                                    const eventWidth =
                                      x(start + event.durationTicks) - x(start);
                                    const current =
                                      active &&
                                      position?.event.event.id === event.id;
                                    const notes = eventAttacks(
                                      event,
                                      arrangement.pattern,
                                      capo,
                                    );
                                    const stroke =
                                      event.stroke ??
                                      (arrangement.pattern === "strum"
                                        ? "down"
                                        : "pluck");
                                    const name =
                                      event.chord?.name ??
                                      (notes.length ? "单音" : "休止");
                                    const selected =
                                      editing?.selected.barId === bar.id &&
                                      editing.selected.eventId === event.id;
                                    return (
                                      <g
                                        key={event.id}
                                        data-preview-event={event.id}
                                        className={
                                          "tab-event " +
                                          (current ? "current " : "") +
                                          (selected ? "selected" : "")
                                        }
                                        role={
                                          editing
                                            ? "group"
                                            : onSelect
                                              ? "button"
                                              : undefined
                                        }
                                        tabIndex={onSelect ? 0 : undefined}
                                        aria-label={
                                          onSelect
                                            ? `编辑第 ${barNumber} 小节的 ${name}`
                                            : undefined
                                        }
                                        onClick={() => {
                                          if (editing && !editing.locked)
                                            editing.onSelect({
                                              barId: bar.id,
                                              eventId: event.id,
                                            });
                                          else onSelect?.(bar.id, event.id);
                                        }}
                                        onKeyDown={(e) => {
                                          if (
                                            onSelect &&
                                            (e.key === "Enter" || e.key === " ")
                                          ) {
                                            e.preventDefault();
                                            onSelect(bar.id, event.id);
                                          }
                                        }}
                                      >
                                        <rect
                                          className="tab-event-hit"
                                          x={x(start)}
                                          y="0"
                                          width={eventWidth}
                                          height="145"
                                        />
                                        {editing && (
                                          <g
                                            role="button"
                                            tabIndex={editing.locked ? -1 : 0}
                                            aria-disabled={editing.locked}
                                            aria-label={
                                              !event.chord && editing.onChordAdd
                                                ? `添加第 ${barNumber} 小节和弦`
                                                : `编辑第 ${barNumber} 小节的 ${name}`
                                            }
                                            className="score-chord-target"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              if (editing.locked) return;
                                              const target = {
                                                barId: bar.id,
                                                eventId: event.id,
                                              };
                                              if (
                                                !event.chord &&
                                                editing.onChordAdd
                                              )
                                                editing.onChordAdd(target);
                                              else editing.onSelect(target);
                                            }}
                                            onKeyDown={(e) => {
                                              if (
                                                !editing.locked &&
                                                (e.key === "Enter" ||
                                                  e.key === " ")
                                              ) {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                const target = {
                                                  barId: bar.id,
                                                  eventId: event.id,
                                                };
                                                if (
                                                  !event.chord &&
                                                  editing.onChordAdd
                                                )
                                                  editing.onChordAdd(target);
                                                else editing.onSelect(target);
                                              }
                                            }}
                                          >
                                            <rect
                                              x={x(start)}
                                              y="0"
                                              width={eventWidth}
                                              height="40"
                                              fill="transparent"
                                            />
                                          </g>
                                        )}
                                        {editing &&
                                          !event.chord &&
                                          eventWidth > 48 && (
                                            <text
                                              className="tab-add-chord"
                                              pointerEvents="none"
                                              x={x(start) + 4}
                                              y="16"
                                            >
                                              和弦 +
                                            </text>
                                          )}
                                        {(stroke === "down" ||
                                          stroke === "up") &&
                                          [
                                            ...new Set(
                                              notes.map((n) => n.offsetTick),
                                            ),
                                          ].map((tick) => {
                                            const strings = notes
                                              .filter(
                                                (n) =>
                                                  n.offsetTick === tick &&
                                                  !isLinkedTechnique(n.technique) &&
                                                  !continuations.has(
                                                    event.id +
                                                      ":" +
                                                      n.offsetTick +
                                                      ":" +
                                                      n.stringIndex,
                                                  ),
                                              )
                                              .map((n) => n.stringIndex);
                                            if (strings.length < 2) return null;
                                            const low =
                                                54 +
                                                (5 - Math.min(...strings)) *
                                                  rowGap,
                                              high =
                                                54 +
                                                (5 - Math.max(...strings)) *
                                                  rowGap;
                                            const from =
                                                stroke === "down" ? low : high,
                                              to =
                                                stroke === "down" ? high : low,
                                              px =
                                                x(start + tick) + step / 2 - 17,
                                              tail =
                                                to - Math.sign(to - from) * 6;
                                            return (
                                              <path
                                                key={tick}
                                                className="tab-strum-arrow"
                                                {...symbolHelp(
                                                  stroke === "down"
                                                    ? "向下扫弦"
                                                    : "向上扫弦",
                                                  (stroke === "down"
                                                    ? "从较粗的弦向较细的弦扫奏（6 → 1）。"
                                                    : "从较细的弦向较粗的弦扫奏（1 → 6）。") +
                                                    "只扫箭头覆盖且谱面标出的弦。",
                                                  35,
                                                )}
                                                data-stroke={stroke}
                                                d={
                                                  "M" +
                                                  px +
                                                  "," +
                                                  from +
                                                  "V" +
                                                  to +
                                                  "M" +
                                                  (px - 3) +
                                                  "," +
                                                  tail +
                                                  "L" +
                                                  px +
                                                  "," +
                                                  to +
                                                  "L" +
                                                  (px + 3) +
                                                  "," +
                                                  tail
                                                }
                                              ></path>
                                            );
                                          })}
                                        {notes.map((note, ni) => (
                                          <g
                                            key={ni}
                                            className="tab-note"
                                            data-technique={note.technique}
                                            data-accent={note.accent || undefined}
                                            data-string={6 - note.stringIndex}
                                            data-fret={note.fret}
                                            data-marker={note.marker}
                                            data-tick={start + note.offsetTick}
                                            data-note-duration={
                                              note.durationTicks
                                            }
                                            data-note-source-tick={
                                              sourceSelection({
                                                barId: bar.id,
                                                eventId: event.id,
                                                tick: note.offsetTick,
                                                stringIndex: note.stringIndex,
                                              }).tick
                                            }
                                            data-note-continuation={
                                              continuations.has(
                                                event.id +
                                                  ":" +
                                                  note.offsetTick +
                                                  ":" +
                                                  note.stringIndex,
                                              ) || undefined
                                            }
                                          >
                                            <rect
                                              {...engravedNoteHelp(
                                                note,
                                                event.chord?.name,
                                                continuations.has(
                                                  event.id +
                                                    ":" +
                                                    note.offsetTick +
                                                    ":" +
                                                    note.stringIndex,
                                                ),
                                              )}
                                              x={
                                                x(start + note.offsetTick) +
                                                step / 2 -
                                                10
                                              }
                                              y={
                                                54 +
                                                (5 - note.stringIndex) *
                                                  rowGap -
                                                9
                                              }
                                              width="20"
                                              height="17"
                                              rx="2"
                                            />
                                            <text
                                              x={
                                                x(start + note.offsetTick) +
                                                step / 2
                                              }
                                              y={
                                                54 +
                                                (5 - note.stringIndex) *
                                                  rowGap +
                                                5
                                              }
                                              textAnchor="middle"
                                            >
                                              {note.technique === "mute"
                                                ? "切"
                                                : note.marker === "cross"
                                                ? "×"
                                                : note.fret}
                                            </text>
                                            {note.technique && note.technique !== "mute" && (
                                              <text
                                                className="expression-mark"
                                                x={x(start + note.offsetTick) + step / 2}
                                                y={54 + (5 - note.stringIndex) * rowGap - 7}
                                                textAnchor="middle"
                                                pointerEvents="none"
                                              >{techniqueMarks[note.technique]}</text>
                                            )}
                                            {note.accent && notes.find(n =>
                                              n.accent && n.offsetTick === note.offsetTick
                                            ) === note && (
                                              <path
                                                className="expression-accent"
                                                {...symbolHelp("重音", "这一拍有标记的音加重力度。", 35)}
                                                transform={`translate(${x(start + note.offsetTick) + step / 2}, 31)`}
                                                d="M-5 -3 L5 0 L-5 3" fill="none"
                                                stroke="#984325" strokeWidth="1.8"
                                              />
                                            )}
                                            {note.tieToNext &&
                                              !(
                                                outgoing.get(
                                                  event.id +
                                                    ":" +
                                                    note.offsetTick +
                                                    ":" +
                                                    note.stringIndex,
                                                ) !== bar.id &&
                                                systemIds.has(
                                                  outgoing.get(
                                                    event.id +
                                                      ":" +
                                                      note.offsetTick +
                                                      ":" +
                                                      note.stringIndex,
                                                  ) ?? "",
                                                )
                                              ) && (
                                                <TabTie
                                                  from={
                                                    x(start + note.offsetTick) +
                                                    step / 2 +
                                                    3
                                                  }
                                                  to={Math.min(
                                                    width - 8,
                                                    x(
                                                      start +
                                                        note.offsetTick +
                                                        note.durationTicks,
                                                    ) +
                                                      step / 2 -
                                                      3,
                                                  )}
                                                  y={
                                                    54 +
                                                    (5 - note.stringIndex) *
                                                      rowGap
                                                  }
                                                  direction={
                                                    outgoing.get(
                                                      event.id +
                                                        ":" +
                                                        note.offsetTick +
                                                        ":" +
                                                        note.stringIndex,
                                                    ) === bar.id
                                                      ? "internal"
                                                      : "outgoing"
                                                  }
                                                  maxRise={rowGap - 13}
                                                />
                                              )}
                                            {incoming.has(
                                              event.id +
                                                ":" +
                                                note.offsetTick +
                                                ":" +
                                                note.stringIndex,
                                            ) &&
                                              incoming.get(
                                                event.id +
                                                  ":" +
                                                  note.offsetTick +
                                                  ":" +
                                                  note.stringIndex,
                                              ) !== bar.id &&
                                              !systemIds.has(
                                                incoming.get(
                                                  event.id +
                                                    ":" +
                                                    note.offsetTick +
                                                    ":" +
                                                    note.stringIndex,
                                                ) ?? "",
                                              ) && (
                                                <TabTie
                                                  from={26}
                                                  to={
                                                    x(start + note.offsetTick) +
                                                    step / 2 -
                                                    3
                                                  }
                                                  y={
                                                    54 +
                                                    (5 - note.stringIndex) *
                                                      rowGap
                                                  }
                                                  direction="incoming"
                                                  maxRise={rowGap - 13}
                                                />
                                              )}
                                          </g>
                                        ))}
                                        {editing &&
                                          points
                                            .filter(
                                              (t) =>
                                                t >= start &&
                                                t < start + event.durationTicks,
                                            )
                                            .map((t) => t - start)
                                            .map((tick) =>
                                              [5, 4, 3, 2, 1, 0].map(
                                                (stringIndex) => {
                                                  const note = notes.find(
                                                    (n) =>
                                                      n.offsetTick === tick &&
                                                      n.stringIndex ===
                                                        stringIndex,
                                                  );
                                                  const selection =
                                                    sourceSelection({
                                                      barId: bar.id,
                                                      eventId: event.id,
                                                      tick,
                                                      stringIndex,
                                                    });
                                                  const picked =
                                                    editing.selected.barId ===
                                                      selection.barId &&
                                                    editing.selected.eventId ===
                                                      selection.eventId &&
                                                    editing.selected.tick ===
                                                      selection.tick &&
                                                    editing.selected
                                                      .stringIndex ===
                                                      stringIndex;
                                                  return (
                                                    <g
                                                      key={
                                                        tick + ":" + stringIndex
                                                      }
                                                      role="button"
                                                      tabIndex={
                                                        editing.locked
                                                          ? -1
                                                          : picked ||
                                                              (editing.selected
                                                                .tick ===
                                                                undefined &&
                                                                start === 0 &&
                                                                tick === 0 &&
                                                                stringIndex ===
                                                                  5)
                                                            ? 0
                                                            : -1
                                                      }
                                                      data-symbol-focus-only="true"
                                                      {...(note
                                                        ? engravedNoteHelp(
                                                            note,
                                                            event.chord?.name,
                                                            continuations.has(
                                                              event.id +
                                                                ":" +
                                                                tick +
                                                                ":" +
                                                                stringIndex,
                                                            ),
                                                          )
                                                        : {})}
                                                      data-note-source-tick={
                                                        selection.tick
                                                      }
                                                      data-note-cell={
                                                        bar.id +
                                                        ":" +
                                                        (start + tick) +
                                                        ":" +
                                                        stringIndex
                                                      }
                                                      aria-label={`第 ${barNumber} 小节 ${beatLabel(start + tick, arrangement.meter)} ${6 - stringIndex} 弦${note ? ` ${note.technique === "mute" ? "" : note.fret + " 品"}${note.technique ? " " + techniqueNames[note.technique] : ""}${note.accent ? " 重音" : ""}` : " 空位"}`}
                                                      aria-disabled={
                                                        editing.locked
                                                      }
                                                      className={
                                                        "score-note-cell " +
                                                        (picked ? "picked" : "")
                                                      }
                                                      onFocus={() => {
                                                        if (
                                                          !clickingCell.current &&
                                                          !editing.locked &&
                                                          !picked
                                                        )
                                                          editing.onSelect(
                                                            selection,
                                                          );
                                                      }}
                                                      onPointerDown={(e) =>
                                                        e.preventDefault()
                                                      }
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        if (!editing.locked) {
                                                          // Accept the next key immediately. The
                                                          // click owns Shift-selection, so focus
                                                          // must not reset the range first.
                                                          clickingCell.current = true;
                                                          try {
                                                            e.currentTarget.focus({ preventScroll: true });
                                                          } finally {
                                                            clickingCell.current = false;
                                                          }
                                                          editing.onSelect(
                                                            selection,
                                                            e.shiftKey,
                                                          );
                                                        }
                                                      }}
                                                      onKeyDown={(e) => {
                                                        e.stopPropagation();
                                                        editing.onKey(
                                                          e,
                                                          selection,
                                                        );
                                                      }}
                                                    >
                                                      <rect
                                                        className="score-cell-hit"
                                                        x={
                                                          cellBounds(
                                                            start + tick,
                                                          ).x
                                                        }
                                                        y={
                                                          54 +
                                                          (5 - stringIndex) *
                                                            rowGap -
                                                          rowGap / 2
                                                        }
                                                        width={
                                                          cellBounds(
                                                            start + tick,
                                                          ).width
                                                        }
                                                        height={rowGap}
                                                      />
                                                      <rect
                                                        pointerEvents="none"
                                                        x={
                                                          x(start + tick) +
                                                          step / 2 -
                                                          12
                                                        }
                                                        y={
                                                          54 +
                                                          (5 - stringIndex) *
                                                            rowGap -
                                                          rowGap / 2
                                                        }
                                                        width="24"
                                                        height={rowGap}
                                                        rx="3"
                                                      />
                                                      {picked && !note && (
                                                        <text
                                                          x={
                                                            x(start + tick) +
                                                            step / 2
                                                          }
                                                          y={
                                                            59 +
                                                            (5 - stringIndex) *
                                                              rowGap
                                                          }
                                                          textAnchor="middle"
                                                        >
                                                          +
                                                        </text>
                                                      )}
                                                    </g>
                                                  );
                                                },
                                              ),
                                            )}
                                      </g>
                                    );
                                  })}
                                  {diagrams.map((diagram) => {
                                    const cue =
                                      practice?.currentChord && diagram.eventIds.includes(practice.currentChord)
                                      ? "current"
                                      : practice?.nextChord && diagram.eventIds.includes(practice.nextChord)
                                        ? "next"
                                        : undefined;
                                    const activate = () => {
                                      if (diagramDisabled) return;
                                      if (editing)
                                        editing.onSelect({ barId: bar.id, eventId: diagram.eventId });
                                      else if (coach) coach(diagram.eventId);
                                      else onSelect?.(bar.id, diagram.eventId);
                                    };
                                    return (
                                      <g
                                        key={diagram.eventId}
                                        className="score-diagram-target"
                                        data-score-chord-event={diagram.eventId}
                                        data-coach-chord={cue}
                                        {...symbolHelp(
                                          "和弦指型 · " + diagram.chord.name,
                                          "竖线从左到右是 6 弦到 1 弦，横格是品位。黑点表示按弦，空心圈表示空弦，图上的 × 表示不弹。" +
                                            (editing
                                              ? "点击可编辑当前和弦。"
                                              : coach && !diagramDisabled
                                                ? "点击查看换指指导。"
                                                : ""),
                                          5,
                                        )}
                                        role={editing || coach ? "button" : undefined}
                                        tabIndex={(editing || coach) && !diagramDisabled ? 0 : undefined}
                                        aria-label={
                                          coach
                                            ? `第 ${barNumber} 小节 ${beatLabel(diagram.tick, arrangement.meter)} ${diagram.chord.name} 换指指导` +
                                              (cue === "current" ? "，当前和弦" : cue === "next" ? "，下一个和弦" : "")
                                            : (editing ? "编辑和弦 " : "和弦 ") + diagram.chord.name
                                        }
                                        aria-disabled={diagramDisabled}
                                        onClick={activate}
                                        onKeyDown={(e) => {
                                          if ((editing || coach) && (e.key === "Enter" || e.key === " ")) {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            if (!e.repeat) activate();
                                          }
                                        }}
                                      >
                                        <rect
                                          className="score-diagram-hit"
                                          rx={practice ? 7 : undefined}
                                          x={diagram.left}
                                          y={-chordSpace + diagram.row * 104 + 6}
                                          width="84"
                                          height="96"
                                          fill="transparent"
                                        />
                                        <ScoreChordDiagram
                                          chord={diagram.chord}
                                          x={diagram.left}
                                          y={-chordSpace + diagram.row * 104 + 6}
                                        />
                                      </g>
                                    );
                                  })}
                                  {showVocal && (
                                    <VocalNotation
                                      bar={bar}
                                      barNumber={barNumber}
                                      meter={arrangement.meter}
                                      points={points}
                                      x={x}
                                      step={step}
                                      width={width}
                                      top={vocalTop}
                                      laneHeight={vocalHeight}
                                      showLabel={localIndex === 0}
                                      positionTick={
                                        active ? position?.tickInBar : undefined
                                      }
                                      editing={
                                        editing
                                          ? {
                                              locked: editing.locked,
                                              active: editing.vocalActive,
                                              selected: editing.vocalSelected,
                                              tickAt,
                                              gridStep: editing.gridStep,
                                              onSelect: editing.onVocalSelect,
                                              onKey: editing.onVocalKey,
                                            }
                                          : undefined
                                      }
                                    />
                                  )}
                                  {showLyrics && <ScoreLyrics
                                    bar={bar}
                                    barNumber={barNumber}
                                    points={points}
                                    x={x}
                                    step={step}
                                    width={width}
                                    top={lyricsTop}
                                    rowHeights={rowHeights}
                                    rowInsets={rowInsets}
                                    lineCount={lines}
                                    fontSize={lyricFontSize}
                                    hitRanges={systemLyricHitRanges.map(
                                      (range) => ({
                                        ...range,
                                        left:
                                          range.left -
                                          localIndex * measureWidth,
                                        right:
                                          range.right -
                                          localIndex * measureWidth,
                                      }),
                                    )}
                                    extensions={lyricExtensions.get(bar.id)}
                                    barStartTick={(barNumber - 1) * limit}
                                    tickAt={tickAt}
                                    snapStep={1}
                                    absoluteTickAt={(clientX) => {
                                      const svg =
                                        root.current?.querySelector<SVGGElement>(
                                          '[data-preview-bar="' +
                                            CSS.escape(bar.id) +
                                            '"]',
                                        )?.ownerSVGElement;
                                      const matrix = svg?.getScreenCTM();
                                      if (!matrix)
                                        return (barNumber - 1) * limit;
                                      const point = new DOMPoint(
                                        clientX,
                                        0,
                                      ).matrixTransform(matrix.inverse());
                                      const scoreX =
                                        point.x - SCORE_STAFF_START_WIDTH;
                                      const index = Math.max(
                                        0,
                                        Math.min(
                                          system.length - 1,
                                          Math.floor(scoreX / measureWidth),
                                        ),
                                      );
                                      return (
                                        (barNumbers.get(system[index].id)! -
                                          1) *
                                          limit +
                                        systemLayouts[index].tickAt(
                                          scoreX - index * measureWidth,
                                        )
                                      );
                                    }}
                                    meter={arrangement.meter}
                                    editing={
                                      editing
                                        ? {
                                            locked: editing.locked,
                                            active: editing.lyricActive,
                                            mode: editing.lyricMode,
                                            onLayout: editing.onLyricLayout,
                                            onChange: editing.onLyricChange,
                                            onBegin: editing.onLyricBegin,
                                            onEnd: editing.onLyricEnd,
                                            onHistory: editing.onLyricHistory,
                                            selected: editing.lyricSelected,
                                            onSelect: editing.onLyricSelect,
                                            onMove: editing.onLyricMove,
                                          }
                                        : undefined
                                    }
                                  />}
                                </g>
                              );
                            })}
                            {showVocal &&
                              vocals
                                .filter(
                                  (note) =>
                                    note.tieToNext && systemIds.has(note.barId),
                                )
                                .map((note) => {
                                  const target = vocals.find(
                                    (n) =>
                                      n.startTick ===
                                        note.startTick + note.durationTicks &&
                                      n.degree === note.degree &&
                                      n.octave === note.octave &&
                                      (n.accidental ?? 0) ===
                                        (note.accidental ?? 0),
                                  );
                                  if (!target || target.barId === note.barId)
                                    return null;
                                  const sourceIndex = system.findIndex(
                                      (b) => b.id === note.barId,
                                    ),
                                    targetIndex = system.findIndex(
                                      (b) => b.id === target.barId,
                                    );
                                  const from =
                                    sourceIndex * measureWidth +
                                    systemLayouts[sourceIndex].x(note.tick) +
                                    systemLayouts[sourceIndex].step / 2 +
                                    3;
                                  const to =
                                    targetIndex >= 0
                                      ? targetIndex * measureWidth +
                                        systemLayouts[targetIndex].x(
                                          target.tick,
                                        ) +
                                        systemLayouts[targetIndex].step / 2 -
                                        3
                                      : measuresWidth - 4;
                                  const y =
                                    chordSpace + vocalTop + vocalTieY(note);
                                  return (
                                    <path
                                      key={note.id}
                                      className="vocal-tie engraved-tie"
                                      data-vocal-tie={
                                        targetIndex >= 0
                                          ? "cross-bar"
                                          : "outgoing"
                                      }
                                      {...symbolHelp(
                                        "唱音延音",
                                        "同音延续，只唱一次；跨小节时持续到续音结束。",
                                        50,
                                      )}
                                      d={tieRibbonPath(
                                        from,
                                        to,
                                        y,
                                        10,
                                        targetIndex >= 0 ? "full" : "outgoing",
                                      )}
                                      fill="#171715"
                                      stroke="none"
                                    />
                                  );
                                })}
                            {showVocal &&
                              vocals
                                .filter((note) => systemIds.has(note.barId))
                                .map((note) => {
                                  const source = vocals.find(
                                    (n) =>
                                      n.tieToNext &&
                                      n.startTick + n.durationTicks ===
                                        note.startTick &&
                                      n.degree === note.degree &&
                                      n.octave === note.octave &&
                                      (n.accidental ?? 0) ===
                                        (note.accidental ?? 0),
                                  );
                                  if (!source || systemIds.has(source.barId))
                                    return null;
                                  const index = system.findIndex(
                                      (b) => b.id === note.barId,
                                    ),
                                    from = index * measureWidth + 26,
                                    to =
                                      index * measureWidth +
                                      systemLayouts[index].x(note.tick) +
                                      systemLayouts[index].step / 2 -
                                      3,
                                    y = chordSpace + vocalTop + vocalTieY(note);
                                  return (
                                    <path
                                      key={"incoming:" + note.id}
                                      className="vocal-tie engraved-tie"
                                      data-vocal-tie="incoming"
                                      {...symbolHelp(
                                        "唱音延音",
                                        "上一谱行同音在此继续保持。",
                                        50,
                                      )}
                                      d={tieRibbonPath(
                                        from,
                                        to,
                                        y,
                                        10,
                                        "incoming",
                                      )}
                                      fill="#171715"
                                      stroke="none"
                                    />
                                  );
                                })}
                            {written
                              .filter(
                                (note) =>
                                  note.tieToNext && systemIds.has(note.barId),
                              )
                              .map((note) => {
                                const target = tieCandidate(written, note);
                                if (
                                  !target ||
                                  target.barId === note.barId ||
                                  !systemIds.has(target.barId)
                                )
                                  return null;
                                const sourceIndex = system.findIndex(
                                  (b) => b.id === note.barId,
                                );
                                const targetIndex = system.findIndex(
                                  (b) => b.id === target.barId,
                                );
                                const sourceLayout = systemLayouts[sourceIndex],
                                  targetLayout = systemLayouts[targetIndex];
                                return (
                                  <TabTie
                                    key={
                                      note.eventId +
                                      ":" +
                                      note.offsetTick +
                                      ":" +
                                      note.stringIndex
                                    }
                                    from={
                                      sourceIndex * measureWidth +
                                      sourceLayout.x(note.startTick % limit) +
                                      sourceLayout.step / 2 +
                                      3
                                    }
                                    to={
                                      targetIndex * measureWidth +
                                      targetLayout.x(target.startTick % limit) +
                                      targetLayout.step / 2 -
                                      3
                                    }
                                    y={
                                      chordSpace +
                                      54 +
                                      (5 - note.stringIndex) * rowGap
                                    }
                                    direction="cross-bar"
                                    maxRise={rowGap - 13}
                                  />
                                );
                              })}
                          </g>
                        </svg>
                      </div>
                      {drawingWidth * scale > availableWidth + 1 && (
                        <p className="tab-scroll-hint">
                          左右滑动当前谱行 · 上下浏览整份编排
                        </p>
                      )}
                    </div>
                  );
                  if (!printLayout) return content;
                  printSystems.push({
                    sectionIndex: si,
                    firstBar: barNumbers.get(system[0].id)!,
                    lastBar: barNumbers.get(system.at(-1)!.id)!,
                    width: drawingWidth,
                    height: drawingHeight,
                    content,
                  });
                  return null;
                })}
                {editing?.sectionEnd(section.id)}
              </div>
            </section>
          );
        })
      )}
      {!!arrangement.sections.length && (
        <footer className="tab-preview-legend">
          {written.some(n => n.technique || n.accent) && <>{techniqueLegend}<br /></>}
          和弦图在上方 · 顶线为 1 弦 · × 随和弦 · 数字指定品位 · 单梁八分 /
          双梁十六分 · 括号 3 为三连音 · 长音横线表示继续保持
          <br />
          {arrangement.pattern === "strum"
            ? "竖排音符表示同拍拨弦；扫弦箭头按弦线方向排列，弧线连接的同音只拨一次。"
            : "按节奏依次拨弦；同起不同长的音分层标注时值，弧线连接的同音只拨一次。"}
        </footer>
      )}
      <ScoreSymbolHelp root={root} revision={arrangement} />
    </div>
  );
  return printLayout ? printLayout.render(printSystems) : preview;
}

function engravedNoteHelp(
  note: Parameters<typeof noteHelp>[0],
  chordName: string | undefined,
  continuation: boolean,
) {
  return continuation
    ? symbolHelp(
        "延音续段",
        "保持前一个同弦同品音，不再拨弦。" +
          rhythmExplanation(note.durationTicks) +
          "点击可调整原音符；谱面拆分不改变演奏时长。",
        30,
      )
    : noteHelp(note, chordName);
}

function TabTie({
  from,
  to,
  y,
  direction,
  maxRise,
}: {
  from: number;
  to: number;
  y: number;
  direction: "incoming" | "outgoing" | "cross-bar" | "internal";
  maxRise: number;
}) {
  return (
    <path
      className="tab-tie engraved-tie"
      {...symbolHelp(
        "延音线",
        "连接相邻的同弦同品音符，合并它们的时值。只拨第一个音，后一个音继续保持。延音可跨过小节线；换行时两端的弧线继续相接。",
        50,
      )}
      data-tie={direction}
      data-note-y={y}
      d={tieRibbonPath(
        from,
        to,
        y - 11,
        maxRise,
        direction === "internal" || direction === "cross-bar"
          ? "full"
          : direction,
      )}
      fill="#171715"
      stroke="none"
    />
  );
}

function layoutBar(
  bar: ArrangementBar,
  width: number,
  limit: number,
  arrangement: Arrangement,
  editing?: ScoreEditing,
) {
  const total = bar.events.reduce((n, e) => n + e.durationTicks, 0);
  const ticks = Math.max(total, limit);
  const gridPoints = barGridPoints(
    bar,
    editing?.gridStep ?? 12,
    ticks,
    arrangement.pattern,
  );
  if (
    editing?.selected.barId === bar.id &&
    editing.selected.tick !== undefined
  ) {
    let offset = 0;
    for (const e of bar.events) {
      if (e.id === editing.selected.eventId) {
        gridPoints.push(offset + editing.selected.tick);
        break;
      }
      offset += e.durationTicks;
    }
  }
  if (editing?.vocalSelected?.barId === bar.id)
    gridPoints.push(editing.vocalSelected.tick);
  if (editing?.lyricSelected?.barId === bar.id)
    gridPoints.push(editing.lyricSelected.tick);
  const rhythm = barRhythm(bar, arrangement.meter, arrangement.pattern);
  const spans: SpacingSpan[] = rhythm.tuplets
    .filter((group) => group.complete)
    .map((group) => ({
      start: group.items[0].tick,
      end: group.items.at(-1)!.tick,
    }));
  const vocals = [...(bar.vocalNotes ?? [])].sort((a, b) => a.tick - b.tick);
  for (let i = 0; i < vocals.length; i++) {
    const first = vocals[i],
      group = vocals.slice(i, i + 3);
    if (
      rhythmShape(first.durationTicks)?.triplet &&
      group.length === 3 &&
      group.every(
        (note, offset) =>
          note.durationTicks === first.durationTicks &&
          note.tick === first.tick + offset * first.durationTicks,
      )
    ) {
      spans.push({ start: first.tick, end: group[2].tick });
      i += 2;
    }
  }
  const { points, step, x, tickAt, cellBounds } = scoreSpacing(
    [...new Set(gridPoints)].sort((a, b) => a - b),
    spans,
    width,
    limit,
    { proportional: !!editing },
  );
  const chordRows: number[] = [];
  const diagrams: {
    eventId: string;
    eventIds: string[];
    tick: number;
    chord: NonNullable<(typeof bar.events)[number]["chord"]>;
    left: number;
    row: number;
  }[] = [];
  let harmonyTick = 0,
    previousChord = "";
  for (const e of bar.events) {
    const signature = e.chord
      ? e.chord.name + ":" + e.chord.frets.join(",") + ":" + e.chord.fingers.join(",")
      : "";
    if (e.chord && signature !== previousChord) {
      const left = Math.max(
        20,
        Math.min(width - 90, x(harmonyTick) + step / 2 - 12),
      );
      let row = chordRows.findIndex((end) => end + 8 <= left);
      if (row < 0) row = chordRows.length;
      chordRows[row] = left + 84;
      diagrams.push({
        eventId: e.id,
        eventIds: [e.id],
        tick: harmonyTick,
        chord: e.chord,
        left,
        row,
      });
    } else if (e.chord) {
      // Repeated attacks share a printed shape but have distinct playback IDs.
      diagrams[diagrams.length - 1].eventIds.push(e.id);
    }
    previousChord = signature;
    harmonyTick += e.durationTicks;
  }

  return {
    total,
    points,
    width,
    step,
    x,
    tickAt,
    cellBounds,
    rhythm,
    diagrams,
    chordRows: chordRows.length,
  };
}
