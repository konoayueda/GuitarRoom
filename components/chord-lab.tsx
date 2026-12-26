"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Play,
  Square,
  Heart,
  Plus,
  ArrowLeft,
  Volume2,
  X,
  Bookmark,
} from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  CHORDS,
  NOTES,
  midiNotes,
  identify,
  type Chord,
} from "@/lib/chords";
import { audioContext, playChord, pluck } from "@/lib/audio";
import { api, jsonBody, Choice } from "./room-controls";
import { toast } from "sonner";
import type { Score } from "@/lib/models";
import { ChordDiagram, ChordTransition, fretLabel, scoreShapes } from "./chord-transition";

export { ChordDiagram };

type Saved = {
  id: string;
  name: string;
  frets: number[];
  note: string;
  capo: number;
};
export default function ChordLab({
  score,
  onBackToScore,
}: {
  score?: Score;
  onBackToScore?: () => void;
}) {
  const shapes = useMemo(() => scoreShapes(score?.arrangement), [score?.arrangement]);
  const [pair, setPair] = useState<[Chord, Chord]>(() => {
    const first = shapes[0] ?? CHORDS[0];
    const second = shapes.find((chord) => chord.name !== first.name)
      ?? shapes[1] ?? CHORDS.find((chord) => chord.name !== first.name)!;
    return [first, second];
  });
  const [mode, setMode] = useState("name"),
    [shape, setShape] = useState(CHORDS[0]),
    [frets, setFrets] = useState(CHORDS[0].frets),
    [capo, setCapo] = useState(score?.capo ?? 0),
    [query, setQuery] = useState(""),
    [saving, setSaving] = useState(false),
    [saveOpen, setSaveOpen] = useState(false),
    [saveName, setSaveName] = useState(""),
    [saveNote, setSaveNote] = useState(""),
    [saved, setSaved] = useState<Saved[]>([]),
    [savedOpen, setSavedOpen] = useState(false),
    [savedError, setSavedError] = useState(""),
    [progression, setProgression] = useState<Chord[]>([]),
    [loop, setLoop] = useState<"pair" | "progression" | null>(null),
    [current, setCurrent] = useState(-1),
    [bpm, setBpm] = useState(String(score?.arrangement?.bpm ?? 72));
  const candidates = identify(frets, capo),
    midis = midiNotes(frets, capo),
    names = [...new Set(CHORDS.map((c) => c.name))].filter((n) =>
      n.toLowerCase().includes(query.trim().replaceAll("♯", "#").toLowerCase()),
    ),
    variants = CHORDS.filter((c) => c.name === shape.name),
    sequence = loop === "pair" ? pair : progression,
    playing = loop === "progression",
    savedId = "shape-" + frets.join("_") + "-" + capo,
    favorite = saved.find((s) => s.id === savedId);
  const lookup = useRef<HTMLElement>(null);
  useEffect(() => {
    void api<Saved[]>("/api/fingerings")
      .then((data) => setSaved((old) => [
        ...old,
        ...data.filter((s) => !old.some((item) => item.id === s.id)),
      ]))
      .catch((error) => setSavedError(error.message));
  }, []);
  const tempo = Math.max(30, Math.min(240, Number(bpm) || 72));
  const pace = useRef(tempo);
  useEffect(() => {
    pace.current = tempo;
  }, [tempo]);
  useEffect(() => {
    if (!loop || !sequence.length) return;
    let ended = false, timer: ReturnType<typeof setTimeout>;
    const nodes = new Set<AudioBufferSourceNode>();
    let i = 0;
    const tick = async () => {
      if (ended) return;
      setCurrent(i);
      try {
        const next = await playChord(sequence[i].frets, capo);
        for (const node of next) {
          if (ended) node.stop();
          else {
            nodes.add(node);
            node.addEventListener("ended", () => nodes.delete(node), { once: true });
          }
        }
      } catch {
        if (!ended) {
          setLoop(null);
          toast.error("无法播放声音。");
        }
        return;
      }
      if (ended) return;
      i = (i + 1) % sequence.length;
      timer = setTimeout(tick, 240000 / pace.current);
    };
    void tick();
    return () => {
      ended = true;
      clearTimeout(timer);
      nodes.forEach((node) => node.stop());
      setCurrent(-1);
    };
  }, [loop, sequence, capo]);
  function pick(chord: Chord) {
    setShape(chord);
    setFrets(chord.frets);
  }
  async function audition() {
    try {
      setLoop(null);
      await playChord(frets, capo);
    } catch {
      toast.error("无法播放声音，请检查浏览器声音设置。");
    }
  }
  async function save() {
    setSaving(true);
    try {
      const s = await api<Saved>("/api/fingerings", {
        method: "POST",
        ...jsonBody({
          id: savedId,
          name: saveName.trim(),
          frets,
          capo,
          note: saveNote,
        }),
      });
      setSaved((old) => [s, ...old.filter((x) => x.id !== s.id)]);
      setSaveOpen(false);
      toast.success("这个按法已收藏");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const compare = (
    <ChordTransition
      shapes={shapes}
      pair={pair}
      onPair={(next) => {
        if (loop === "pair") setLoop(null);
        setPair(next);
      }}
      capo={capo}
      playing={loop === "pair"}
      current={current}
      onLoop={() => setLoop(loop === "pair" ? null : "pair")}
    />
  );
  return (
    <div className="lab-page chord-workspace">
      <header className="cw-row cw-heading">
        <h1>和弦实验室</h1>
        {onBackToScore && (
          <button className="button secondary-button" onClick={onBackToScore}>
            <ArrowLeft size={16} />返回曲谱
          </button>
        )}
        {score && <span className="cw-title" title={score.title}>{score.title}</span>}
        <div className="cw-row cw-global">
          <label className="cw-tempo" title="换指对照及和弦进行的循环速度">
            <input
              type="number" min={30} max={240} aria-label="和弦进行速度"
              value={bpm} onChange={(e) => setBpm(e.target.value)}
              onBlur={() => setBpm(String(Math.round(tempo)))}
            />
            BPM
          </label>
          <label className="cw-capo">
            变调夹
            <Choice
              label="和弦变调夹"
              value={String(capo)}
              onChange={(v) => setCapo(Number(v))}
              options={Array.from({ length: 13 }, (_, i) => ({
                value: String(i),
                label: i === 0 ? "不使用" : i + " 品",
              }))}
            />
          </label>
          <button className="button secondary-button" onClick={() => setSavedOpen(true)}>
            <Bookmark size={16} />指型收藏 {saved.length}
          </button>
        </div>
      </header>
      <div className="cw-layout" data-score={shapes.length > 0}>
        {shapes.length > 0 && compare}
        <section className="cw-panel cw-lookup" aria-label="查找和弦" ref={lookup}>
          <Tabs
            value={mode}
            onValueChange={(next) => {
              if (next === "name") pick(shape);
              setMode(next);
            }}
          >
            <TabsList className="cw-tabs">
              <TabsTrigger value="name">按名称查指型</TabsTrigger>
              <TabsTrigger value="fret">点指板反查</TabsTrigger>
            </TabsList>
          </Tabs>
          {mode === "name" ? (
            <>
              <input
                className="chord-search"
                aria-label="搜索和弦名称"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索 C、Am、Fmaj7…"
              />
              <div className="cw-presets">
                {names.map((n) => (
                  <button
                    aria-pressed={shape.name === n}
                    key={n}
                    onClick={() => pick(CHORDS.find((c) => c.name === n)!)}
                  >
                    {n}
                  </button>
                ))}
              </div>
              {!names.length && (
                <p className="cw-caption">没有匹配的名称，可以切换到指板反查。</p>
              )}
            </>
          ) : (
            <>
              <div className="cw-row">
                <span className="cw-caption">逐弦点选，横滑查看高品位</span>
                <button
                  className="text-button"
                  onClick={() => setFrets([-1, -1, -1, -1, -1, -1])}
                >
                  清空指板
                </button>
              </div>
              <div className="cw-frets" aria-label="六弦指板">
                {frets.map((fret, s) => (
                  <div className="cw-string" key={s}>
                    <strong>{6 - s} 弦 <span>{"EADGBE"[s]}</span></strong>
                    {Array.from({ length: 26 }, (_, n) => n - 1).map((n) => (
                      <button
                        aria-label={(6 - s) + "弦" +
                          (n === -1 ? "不弹" : n === 0 ? "空弦" : n + "品")}
                        aria-pressed={n === fret}
                        key={n}
                        onClick={() => setFrets((old) =>
                          old.map((v, i) => i === s ? n : v),
                        )}
                      >
                        <span>{n === -1 ? "×" : n === 0 ? "○" : n}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="cw-details">
            <div className="cw-position">
              {mode === "name" && (
                <>
                  <div className="cw-variants">
                    <strong>{shape.name}</strong>
                    {variants.length > 1 && variants.map((v, i) => (
                      <button
                        key={i} aria-pressed={shape === v}
                        onClick={() => pick(v)}
                      >
                        按法 {i + 1}
                      </button>
                    ))}
                  </div>
                  <ChordDiagram frets={frets} fingers={shape.fingers} />
                </>
              )}
              <p className="cw-fret-label">{fretLabel(frets)}</p>
              <p className="cw-caption">6 弦至 1 弦 · 品位相对变调夹</p>
              <p className="cw-caption">○ 空弦 · × 不弹{mode === "name" && " · 点内为指号"}</p>
            </div>
            <aside className="cw-result">
              <span className="cw-caption">当前发声</span>
              <h2>
                {candidates[0]?.name ||
                  (midis.length === 1 ? NOTES[midis[0] % 12] : "—")}
              </h2>
              <p>
                {candidates[0]?.label ||
                  (midis.length ? "暂未匹配到常见和弦" : "选择指型开始探索")}
              </p>
              <div className="cw-tones">
                {[...new Set(midis.map((n) => n % 12))].map((n) => (
                  <button
                    key={n}
                    aria-label={"试听" + NOTES[n]}
                    onClick={async () => {
                      try {
                        setLoop(null);
                        await audioContext().resume();
                        pluck(midis.find((m) => m % 12 === n)!);
                      } catch {
                        toast.error("无法播放声音");
                      }
                    }}
                  >
                    {NOTES[n]}
                  </button>
                ))}
              </div>
              <span className="cw-caption">点击音名，听组成音</span>
              <button
                className="button primary full-width"
                disabled={!midis.length}
                onClick={audition}
              >
                <Volume2 size={17} />
                试听和弦
              </button>
              <button
                className="button secondary-button full-width"
                disabled={!midis.length}
                onClick={() => {
                  setSaveName(favorite?.name ?? candidates[0]?.name ?? "");
                  setSaveNote(favorite?.note ?? "");
                  setSaveOpen(true);
                }}
              >
                <Heart size={16} />
                {favorite ? "编辑已收藏按法" : "收藏这个按法"}
              </button>
              {candidates.length > 1 && (
                <div className="cw-caption">
                  同音组也称{" "}
                  {candidates
                    .slice(1)
                    .map((c) => c.name)
                    .join("、")}
                </div>
              )}
              <button
                className="text-button"
                disabled={!midis.length || progression.length >= 8}
                onClick={() =>
                  setProgression((p) => [
                    ...p,
                    {
                      name: candidates[0]?.name ?? favorite?.name ?? "自选",
                      frets: [...frets],
                      fingers: [],
                    },
                  ])
                }
              >
                <Plus size={15} />
                加入练习进行
              </button>
            </aside>
          </div>
        </section>
        {!shapes.length && compare}
      </div>
      <section className="cw-panel cw-practice">
        <div className="cw-row">
          <h2>我的和弦进行</h2>
          <span className="cw-caption">{progression.length} / 8 个和弦 · 每个 4 拍</span>
          <button
            className="button primary"
            disabled={!progression.length}
            onClick={() => setLoop(playing ? null : "progression")}
          >
            {playing ? <Square size={15} /> : <Play size={15} />}
            {playing ? "停止循环" : "循环试听"}
          </button>
        </div>
        <div className="cw-slots">
          {progression.length ? (
            progression.map((ch, i) => (
              <div key={i} className={playing && current === i ? "playing" : ""}>
                <span>{String(i + 1).padStart(2, "0")}</span>
                <strong>{identify(ch.frets, capo)[0]?.name ?? ch.name}</strong>
                <button
                  aria-label={"移除进行中的第" + (i + 1) + "个和弦"}
                  onClick={() => {
                    if (playing) setLoop(null);
                    setProgression((p) => p.filter((_, n) => n !== i));
                  }}
                >
                  <X size={13} />
                </button>
              </div>
            ))
          ) : (
            <p className="cw-caption">
              在上方找到喜欢的和弦，点击「加入练习进行」。
            </p>
          )}
        </div>
      </section>
      <Dialog open={savedOpen} onOpenChange={setSavedOpen}>
        <DialogContent className="cw-saved">
          <DialogHeader>
            <DialogTitle>我的指型收藏</DialogTitle>
            <DialogDescription>
              {saved.length ? "选择一个按法，在指板上继续试弹。" : "试弹后点击「收藏这个按法」，即可在这里找到它。"}
            </DialogDescription>
          </DialogHeader>
          {savedError && <p className="form-error" role="alert">{savedError}</p>}
          <div className="cw-saved-list">
            {saved.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  setLoop(null);
                  setMode("fret");
                  setFrets(s.frets);
                  setCapo(s.capo);
                  setSavedOpen(false);
                  lookup.current?.scrollIntoView({ block: "nearest" });
                }}
              >
                <strong>{s.name}</strong>
                <span>{fretLabel(s.frets)} · Capo {s.capo}</span>
                {s.note && <small>{s.note}</small>}
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{favorite ? "编辑已收藏按法" : "收藏这个按法"}</DialogTitle>
            <DialogDescription>
              保留具体品位和变调夹位置，再写一句自己的备注。
            </DialogDescription>
          </DialogHeader>
          <div className="form-grid">
            <label className="span-two">
              名称
              <input
                value={saveName}
                maxLength={60}
                onChange={(e) => setSaveName(e.target.value)}
              />
            </label>
            <label className="span-two">
              指法备注
              <textarea
                value={saveNote}
                maxLength={500}
                onChange={(e) => setSaveNote(e.target.value)}
                placeholder="例如：副歌用这个，接 G 更顺手。"
              />
            </label>
          </div>
          <button
            className="button primary"
            disabled={saving || !saveName.trim()}
            onClick={save}
          >
            {saving ? "保存中…" : "保存按法"}
          </button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
