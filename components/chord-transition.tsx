import { ArrowRight, ArrowRightLeft, Play, Square } from "lucide-react";
import { CHORDS, transition, type Chord } from "@/lib/chords";
import type { Arrangement } from "@/lib/arrangement";

const fingers = ["", "食指", "中指", "无名指", "小指"];

export function scoreShapes(arrangement?: Arrangement) {
  const unique = new Map<string, Chord>();
  for (const section of arrangement?.sections ?? [])
    for (const bar of section.bars)
      for (const { chord } of bar.events) {
        if (!chord) continue;
        const key = JSON.stringify([chord.name, chord.frets, chord.fingers]);
        if (!unique.has(key)) unique.set(key, chord);
      }
  return [...unique.values()];
}

export function fretLabel(frets: number[]) {
  return frets.map((f) => (f < 0 ? "×" : f)).join(" · ");
}

export function ChordDiagram({
  frets,
  fingers: fingerNumbers = [],
  small = false,
  held,
  barres = [],
  priority,
}: {
  frets: number[];
  fingers?: number[];
  small?: boolean;
  held?: Set<number>;
  barres?: { finger: number; fret: number; fromString: number; toString: number }[];
  /** Guitar strings 6–1, unlike held which uses indices into frets. */
  priority?: Set<number>;
}) {
  const pressed = frets.filter((n) => n > 0);
  const high = Math.max(4, ...pressed);
  const base = high > 5 ? Math.min(21, ...pressed) : 1;
  // On widely spaced custom shapes label the actual occupied frets instead
  // of drawing squeezed dots, or clipping frets outside a fixed window.
  const compact = high - base >= 6;
  const rows = compact
    ? [...new Set(pressed)].sort((a, b) => a - b)
    : Array.from({ length: Math.max(4, high - base + 1) }, (_, i) => base + i);
  const height = 128 / rows.length;
  const y = (i: number) => 27 + i * height;
  const x = (i: number) => 30 + i * 27;
  const spans = barres.filter(({ fret, fromString, toString }) =>
    rows.includes(fret) && fromString !== toString);
  const first = priority?.size ? frets.flatMap((f, i) =>
    f >= 0 && priority.has(6 - i)
      ? [`${6 - i} 弦` + (f ? ` ${f} 品` : "空弦")]
      : []) : [];
  const description = [
    "六弦到一弦按法 " + frets.map((f) => f < 0 ? "不弹" : f + "品").join("，"),
    ...spans.map(({ finger, fret, fromString, toString }) =>
      `${fingers[finger] ?? ""}在第 ${fret} 品横按 ${fromString} 弦至 ${toString} 弦`),
    ...(first.length ? ["优先处理 " + first.join("、")] : []),
  ].join("。");
  return (
    <svg
      className={small ? "chord-diagram small" : "chord-diagram"}
      viewBox="0 0 186 180"
      role="img"
      aria-label={description}
    >
      {rows.map((n, i) => (
        <g key={n}>
          <text x="16" y={y(i + 0.5) + 5} textAnchor="end" fontSize="14" fill="#696358">
            {n}
          </text>
          <line x1="30" x2="165" y1={y(i)} y2={y(i)}
            stroke="#625b4e" strokeWidth={i === 0 && n === 1 ? 4 : 1}
            strokeDasharray={i && rows[i - 1] + 1 < n ? "4 3" : undefined} />
        </g>
      ))}
      <line x1="30" y1="155" x2="165" y2="155" stroke="#625b4e" />
      {spans.map(({ finger, fret, fromString, toString }) => {
        const cy = y(rows.indexOf(fret) + 0.5);
        return (
          <line key={`${finger}-${fret}-${fromString}-${toString}`} data-barre={finger}
            x1={x(6 - fromString)} x2={x(6 - toString)} y1={cy} y2={cy}
            stroke="#70563f" strokeOpacity="0.45" strokeWidth="11" strokeLinecap="round" />
        );
      })}
      {frets.map((fret, i) => {
        const cy = y(rows.indexOf(fret) + 0.5);
        const known = !!fingerNumbers[i];
        const keep = held?.has(i);
        const ink = keep ? "#344238" : known || !held ? "#a3452e" : "#696358";
        const early = fret >= 0 && priority?.has(6 - i);
        return (
          <g key={i} transform={"translate(" + x(i) + ",0)"} textAnchor="middle"
            data-priority-string={early ? 6 - i : undefined}>
            <line y1="27" y2="155" stroke="#625b4e" strokeWidth={2.1 - i * 0.2} />
            {early && (
              <circle cy={fret ? cy : 12} r={fret ? 11.7 : 10}
                stroke="#c57700" strokeWidth="3.2" fill="#ffe3a0" />
            )}
            <text y="174" fontSize="14" fill={early ? "#874900" : "#514d43"}
              fontWeight={early ? "700" : undefined}>{6 - i}</text>
            {fret <= 0 ? (
              <text y="19" fontSize="20" fill="#35332c">{fret < 0 ? "×" : "○"}</text>
            ) : (
              <>
                <circle cy={cy} r="10.5" stroke={ink} strokeWidth="2.2"
                  fill={held && !keep ? (early ? "#fff0c2" : "#fffefb") : ink} />
                <text y={cy + 5} fill={held && !keep ? ink : "white"} fontWeight="700" fontSize="14">
                  {fingerNumbers[i] || (held ? "?" : "")}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function locations(chord: Chord, finger: number, held: Set<number>) {
  return chord.frets.flatMap((fret, index) =>
    fret > 0 && chord.fingers[index] === finger && !held.has(index)
      ? [(6 - index) + " 弦 " + fret + " 品"]
      : [],
  ).join("、");
}

export function ChordTransition({
  shapes, pair, onPair, playing, current, onLoop, capo,
}: {
  shapes: Chord[];
  pair: [Chord, Chord];
  onPair: (pair: [Chord, Chord]) => void;
  playing: boolean;
  current: number;
  onLoop: () => void;
  capo: number;
}) {
  const [from, to] = pair;
  const held = new Set(transition(from, to).held
    .filter((point) => point.finger > 0)
    .map((point) => 6 - point.string));
  const all = [...shapes, ...CHORDS];
  const selected = pair.map((chord) => {
    const index = all.indexOf(chord);
    if (index >= 0) return index;
    // A late save can rehydrate the very same shape into a new object.
    return all.findIndex((other) => other.name === chord.name &&
      other.frets.every((f, i) => f === chord.frets[i]) &&
      other.fingers.every((f, i) => f === chord.fingers[i]));
  });
  const source = selected.every((index) => index >= 0 && index < shapes.length);
  const unknown = pair.some((c) => c.frets.some((f, i) => f > 0 && !c.fingers[i]));
  const moved = [1, 2, 3, 4, 0].flatMap((finger) => {
    const start = locations(from, finger, held);
    const end = locations(to, finger, held);
    if (!start && !end) return [];
    return [{
      finger,
      start,
      end,
      action: !finger ? "未标" : start && end ? "移动" : unknown ? "对照" : end ? "落指" : "松开",
    }];
  });
  return (
    <section className="cw-panel cw-compare" aria-label="换指对照">
      <div className="cw-row">
        <h2>换指对照</h2>
        <span className="cw-caption">
          {source ? "谱内按法" : "手动对照"} · {capo ? "Capo " + capo : "无变调夹"}
        </span>
      </div>
      <div className="cw-duet">
        {pair.map((chord, i) => (
          <div className="cw-shape" key={i} data-playing={playing && current === i}>
            <select
              aria-label={i ? "目标和弦" : "起始和弦"}
              title={chord.name + " · " + fretLabel(chord.frets)}
              value={selected[i]}
              onChange={(e) => {
                const choice = all[Number(e.target.value)];
                onPair(i ? [from, choice] : [choice, to]);
              }}
            >
              {[shapes, CHORDS].map((group, n) => group.length ? (
                <optgroup label={n ? "常用按法" : "谱内按法"} key={n}>
                  {group.map((item, j) => (
                    <option key={j} value={n ? shapes.length + j : j}>
                      {selected[i] === (n ? shapes.length + j : j)
                        ? item.name
                        : item.name + " · " + fretLabel(item.frets)}
                    </option>
                  ))}
                </optgroup>
              ) : null)}
            </select>
            <ChordDiagram frets={chord.frets} fingers={chord.fingers} small held={held} />
            <div className="cw-fret-values" aria-hidden="true">
              {chord.frets.map((fret, s) => <span key={s}>{fret < 0 ? "×" : fret}</span>)}
            </div>
          </div>
        ))}
        <button className="cw-swap" aria-label="交换起始和目标和弦"
          title="交换两个按法" onClick={() => onPair([to, from])}>
          <ArrowRightLeft size={19} />
        </button>
      </div>
      <div className="cw-guide" aria-live="polite">
        <div className="cw-held">
          <b>保留</b>
          <span>{held.size
            ? [...held].map((i) => fingers[to.fingers[i]] + " " + (6 - i) + " 弦 " + to.frets[i] + " 品").join("、")
            : unknown ? "没有可确认的同指同位" : "没有同指同位"}</span>
        </div>
        {moved.map(({ finger, start, end, action }) => (
          <div key={finger}>
            <b>{action}</b>
            <span>
              {fingers[finger] || "指号未知"} {start || "—"} <ArrowRight size={15} /> {end || "—"}
            </span>
          </div>
        ))}
      </div>
      <div className="cw-row cw-loop">
        <span className="cw-caption">{unknown ? "？ 未标手指，仅对照品位" : "图中 1 至 4 依次为食指至小指"}</span>
        <button className="button primary" onClick={onLoop}>
          {playing ? <Square size={16} /> : <Play size={16} />}
          {playing ? "停止换指循环" : "循环这两个和弦"}
        </button>
      </div>
    </section>
  );
}
