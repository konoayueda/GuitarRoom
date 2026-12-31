"use client";

import { useMemo, useState } from "react";
import {
  blankPattern, deletePattern, readPatterns, rhythmPresets, savePattern, type RhythmPattern,
} from "@/lib/rhythm-pattern";

type Meter = RhythmPattern["meter"];

function load() {
  try { return { saved: readPatterns(localStorage), error: "" }; }
  catch (e) { return { saved: [], error: message(e) }; }
}
function message(error: unknown) {
  return error instanceof Error && error.name === "Error" ? error.message : "浏览器无法读写节奏型，请检查存储权限。";
}

export function useRhythmPatterns(initialMeter: Meter, initialPattern?: RhythmPattern) {
  const [library, setLibrary] = useState(load);
  const [selected, setSelected] = useState(() => initialPattern ?? rhythmPresets(initialMeter)[1]);
  const [draft, setDraft] = useState<RhythmPattern>();
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(false);
  const [index, select] = useState(0);
  const pattern = draft ?? selected;
  const { meter } = pattern;
  const presets = useMemo(() => rhythmPresets(meter), [meter]);
  const mine = library.saved.filter(p => p.meter === meter);
  const source = initialPattern?.meter === meter ? initialPattern : undefined;
  const personal = selected.id.startsWith("user:");
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(selected);
  function canDiscard() {
    return !dirty || window.confirm("当前节奏型还有未保存的修改。放弃修改吗？");
  }
  function activate(next: RhythmPattern, edit = false) {
    setSelected(next);
    setDraft(undefined);
    setNotice("");
    setEditing(edit);
    select(0);
  }
  function switchTo(id: string) {
    const next = [source, ...mine, ...presets].find(p => p?.id === id);
    if (next && canDiscard()) activate(next);
  }
  function changeMeter(m: Meter) {
    if (canDiscard()) activate(rhythmPresets(m)[1]);
  }
  function create(stepTicks: number) {
    if (canDiscard()) activate(blankPattern(meter, stepTicks), true);
  }
  function change(next: RhythmPattern) {
    setNotice("");
    setDraft(next);
  }
  function refresh() {
    const next = load();
    setLibrary(next);
    return next;
  }
  function unchanged() {
    const list = readPatterns(localStorage);
    if (JSON.stringify(list.find(p => p.id === selected.id)) !== JSON.stringify(selected)) {
      throw new Error("节奏型已在其他页面更改或删除，请另存或重新打开。");
    }
  }
  function save(replace: boolean) {
    try {
      if (replace) unchanged();
      const saved = savePattern(localStorage, pattern, replace ? selected.id : undefined);
      refresh();
      activate(saved, true);
      setNotice("已保存到此浏览器的「我的节奏型」。");
    } catch (e) { setNotice(message(e)); }
  }
  function remove() {
    if (!personal || !window.confirm("删除「" + selected.name + "」和当前修改？此操作无法撤销。")) return;
    try {
      unchanged();
      deletePattern(localStorage, selected.id);
      refresh();
      activate(presets[1]);
      setNotice("已删除「" + selected.name + "」。");
    } catch (e) { setNotice(message(e)); }
  }

  return {
    pattern, selected, personal, source, mine, presets, index, select, notice: library.error || notice,
    save, remove, switchTo, changeMeter, create, dirty, change, editing, setEditing, canDiscard,
  };
}
