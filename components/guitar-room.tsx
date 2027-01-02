"use client";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  FolderHeart,
  LayoutGrid,
  AudioLines,
  List,
  Plus,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Toaster, toast } from "sonner";
import {
  DEMOS,
  normalizeScore,
  statusLabels,
  type Score,
  type ScorePatch,
  type ScoreLibrary,
} from "@/lib/models";
import { api, jsonBody, Choice } from "./room-controls";
import ImportDialog from "./import-dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "./ui/alert-dialog";
import Reader from "./reader";
import { useNoteDrafts } from "@/hooks/use-note-drafts";
import type { RecognitionDraft } from "@/lib/recognition";
import type { Arrangement } from "@/lib/arrangement";
import ChordLab from "./chord-lab";
import { clearPractice } from "@/lib/practice-position";
import { clearPracticeLog } from "@/lib/practice-log";
import { clearJournal } from "@/lib/training-journal";
import { clearPerformances } from "@/lib/performance-history";
import ListeningRoom from "./listening-room";
import type { PracticeSegment, SaveSegments } from "@/lib/practice-segments";
import { LibraryNav, LibraryFeature, LibraryEntry } from "./score-library";
import BackupExportDialog from "./backup-export-dialog";
const PracticeCenter = lazy(() => import("./practice-center"));
const StartGuide = lazy(() => import("./start-guide"));

export default function GuitarRoom() {
  const [tuning, setTuning] = useState(false);
  const [scores, setScores] = useState<Score[]>(DEMOS),
    [view, setView] = useState("library"),
    [active, setActive] = useState<string | null>(null),
    [resume, setResume] = useState<boolean | PracticeSegment | "guided">(false),
    [labFromReader, setLabFromReader] = useState(false),
    [libraryOrigin, setLibraryOrigin] = useState("library"),
    [layout, setLayout] = useState<"cards" | "list">("cards"),
    [importing, setImporting] = useState(false),
    [filter, setFilter] = useState("all"),
    [query, setQuery] = useState(""),
    [sort, setSort] = useState("recent"),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const [exportTarget, setExportTarget] = useState<{
    scoreId?: string;
    pending: Promise<unknown>;
  } | null>(null);
  const exporting = exportTarget !== null;
  const [checkingBackup, setCheckingBackup] = useState(false),
    [restoring, setRestoring] = useState(false),
    [restoreError, setRestoreError] = useState("");
  const [restoreTarget, setRestoreTarget] = useState<{
    file: File;
    name: string;
    scores: number;
    pages: number;
    fingerings: number;
    segments: number;
    practice?: {
      summary: string;
      enabled: boolean;
      restore: (scores: Score[]) => { message: string; warning: boolean };
    };
  } | null>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const [arrangementDrafts, setArrangementDrafts] = useState<
    Record<string, Arrangement>
  >({});
  const [recognitionDrafts, setRecognitionDrafts] = useState<
    Record<string, RecognitionDraft>
  >({});
  const notes = useNoteDrafts();
  const restoreNotes = notes.restore;
  const unprotectedNote = Object.values(notes.active).some(entry => !entry.cached);
  function hasUnsavedDraft(scoreId: string) {
    return !!(notes.active[scoreId] || arrangementDrafts[scoreId] || recognitionDrafts[scoreId]);
  }
  useEffect(() => {
    if (
      !unprotectedNote &&
      !Object.keys(arrangementDrafts).length &&
      !Object.keys(recognitionDrafts).length
    )
      return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [arrangementDrafts, recognitionDrafts, unprotectedNote]);
  const [deleteTarget, setDeleteTarget] = useState<Score | null>(null),
    [deleting, setDeleting] = useState(false),
    [deleteError, setDeleteError] = useState("");
  const deletingIds = useRef(new Set<string>());
  const confirmedDeletedIds = useRef(new Set<string>());
  const ref = useRef(scores),
    persisted = useRef(new Set<string>()),
    queue = useRef<Promise<unknown>>(Promise.resolve());
  const load = useCallback(async () => {
    setLoading(true);
    const startingVersions = new Map(
      ref.current.map((s) => [s.id, s.updatedAt]),
    );
    try {
      const library = await api<ScoreLibrary | Score[]>("/api/scores");
      const data = (Array.isArray(library) ? library : library.scores).map(
        normalizeScore,
      );
      const dismissed = Array.isArray(library) ? [] : library.dismissedDemoIds;
      // A delayed list response must not roll back completed saves or imports.
      const merged = new Map(data.map((s) => [s.id, s]));
      for (const local of ref.current) {
        const remote = merged.get(local.id);
        if (
          remote
            ? local.updatedAt > remote.updatedAt ||
              (local.updatedAt === remote.updatedAt && local.lastOpened > remote.lastOpened)
            : persisted.current.has(local.id) &&
              startingVersions.get(local.id) !== local.updatedAt
        )
          merged.set(local.id, local);
      }
      persisted.current = new Set(merged.keys());
      const all = [
        ...merged.values(),
        ...DEMOS.filter(
          (s) => !persisted.current.has(s.id) && !dismissed.includes(s.id),
        ),
      ];
      const visible = all.filter((s) => !confirmedDeletedIds.current.has(s.id));
      restoreNotes(visible);
      ref.current = visible;
      setScores(visible);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [restoreNotes]);
  useEffect(() => {
    // This effect initializes the personal room from its storage API.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  const update = useCallback(
    (id: string, change: ScorePatch): Promise<Score> => {
      if (deletingIds.current.has(id))
        return Promise.reject(new Error("曲谱正在删除，请稍候。"));
      const task = queue.current
        .catch(() => {})
        .then(async () => {
          let current = ref.current.find((s) => s.id === id);
          if (!current) throw new Error("找不到曲谱。");
          if (!persisted.current.has(id) && current.demoId !== undefined) {
            current = await api<Score>("/api/scores", {
              method: "POST",
              ...jsonBody({ demoId: current.demoId }),
            });
            persisted.current.add(id);
            ref.current = ref.current.map((s) => (s.id === id ? current! : s));
            setScores(ref.current);
          }
          const patch = typeof change === "function" ? change(current) : change;
          if (patch.lastOpened !== undefined &&
              Object.keys(patch).every(key => key === "lastOpened" || key === "lastPage")) {
            const progress = await api<Pick<Score, "lastOpened" | "lastPage">>(
              "/api/scores/" + id + "/progress",
              { method: "PATCH", ...jsonBody(patch) },
            );
            // Progress acknowledgments never replace the local content/version pair.
            const latest = ref.current.find(s => s.id === id) ?? current;
            if (progress.lastOpened < latest.lastOpened) return latest;
            const result = { ...latest, lastPage: progress.lastPage, lastOpened: progress.lastOpened };
            ref.current = ref.current.map(s => s.id === id ? result : s);
            setScores(ref.current);
            return result;
          }
          const normalized = {
            ...patch,
            expectedUpdatedAt: current.updatedAt,
            ...(patch.pages
              ? {
                  pages: patch.pages.map((p) => ({
                    id: p.id,
                    rotation: p.rotation,
                  })),
                }
              : {}),
          };
          const result = normalizeScore(
            await api<Score>("/api/scores/" + id, {
              method: "PATCH",
              ...jsonBody(normalized),
            }),
          );
          // Saving a note must not invalidate the playing plan or its drill.
          if (current.arrangement && !("arrangement" in patch) &&
              JSON.stringify(result.arrangement) === JSON.stringify(current.arrangement))
            result.arrangement = current.arrangement;
          ref.current = ref.current.map((s) => (s.id === id ? result : s));
          setScores(ref.current);
          return result;
        });
      queue.current = task;
      return task;
    },
    [],
  );
  function requestDelete(score: Score) {
    setDeleteError("");
    setDeleteTarget(score);
  }
  async function removeScore() {
    if (!deleteTarget || deletingIds.current.has(deleteTarget.id)) return;
    const id = deleteTarget.id;
    deletingIds.current.add(id);
    setDeleting(true);
    setDeleteError("");
    const task = queue.current
      .catch(() => {})
      .then(async () => {
        const current = ref.current.find((s) => s.id === id);
        if (!current) throw new Error("找不到曲谱，请刷新曲谱库。");
        const result = await api<{ deleted: boolean; cleanupPending: boolean }>(
          "/api/scores/" + id,
          {
            method: "DELETE",
            ...jsonBody({ expectedUpdatedAt: current.updatedAt }),
          },
        );
        confirmedDeletedIds.current.add(id);
        notes.remove(current);
        clearPractice(id);
        clearPracticeLog(id);
        clearJournal(id);
        clearPerformances(id);
        ref.current = ref.current.filter((s) => s.id !== id);
        setScores(ref.current);
        persisted.current.delete(id);
        setArrangementDrafts((old) => {
          const next = { ...old };
          delete next[id];
          return next;
        });
        setRecognitionDrafts((old) => {
          const next = { ...old };
          delete next[id];
          return next;
        });
        if (active === id) {
          setActive(null);
          setView("library");
        }
        setDeleteTarget(null);
        if (result.cleanupPending)
          toast.warning("曲谱已移除，原文件暂未清理；再次打开曲谱库时会重试。");
        else toast.success("曲谱及其原文件、笔记和编排已删除");
      });
    queue.current = task;
    try {
      await task;
    } catch (e) {
      setDeleteError((e as Error).message);
    } finally {
      deletingIds.current.delete(id);
      setDeleting(false);
    }
  }
  function saveSegments(score: Score): SaveSegments {
    return async practiceSegments => {
      await update(score.id, current => {
        if (JSON.stringify(current.practiceSegments ?? []) !== JSON.stringify(score.practiceSegments ?? []))
          throw new Error("练习段列表有更新，请重新打开列表核对。");
        return { practiceSegments };
      });
    };
  }
  function openScore(score: Score, resume: boolean | PracticeSegment | "guided" = false) {
    setLibraryOrigin(["favorites", "practice", "guide"].includes(view) ? view : "library");
    setResume(resume);
    setActive(score.id);
    setView("reader");
    window.scrollTo(0, 0);
    void update(score.id, { lastOpened: Date.now() }).catch((e) =>
      toast.error(e.message),
    );
  }
  const actions = useRef({ openScore });
  useEffect(() => {
    actions.current = { openScore };
  });
  useEffect(() => {
    const context = (
      document as Document & {
        modelContext?: {
          registerTool: (
            tool: unknown,
            options?: unknown,
          ) => void | Promise<void>;
        };
      }
    ).modelContext;
    if (!context?.registerTool) return;
    const abort = new AbortController();
    const tools = [
      {
        name: "list_scores",
        title: "列出我的曲谱",
        description: "读取曲谱库中的曲名、标识和练习状态。",
        inputSchema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, untrustedContentHint: true },
        execute(input: unknown) {
          if (!input || typeof input !== "object" || Object.keys(input).length)
            throw new Error("Expected an empty object");
          return ref.current.map((s) => ({
            id: s.id,
            title: s.title,
            status: s.status,
            favorite: s.favorite,
            pages: s.pages.length,
          }));
        },
      },
      {
        name: "open_score_reader",
        title: "打开曲谱阅读器",
        description: "按标识打开已有曲谱，并更新最近打开时间。",
        inputSchema: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false },
        async execute(input: unknown) {
          if (
            !input ||
            typeof input !== "object" ||
            Object.keys(input).length !== 1 ||
            !("id" in input) ||
            typeof input.id !== "string"
          )
            throw new Error("Expected a score id");
          const score = ref.current.find((s) => s.id === input.id);
          if (!score) throw new Error("Score not found");
          actions.current.openScore(score);
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
          return { id: score.id, title: score.title, view: "reader" };
        },
      },
    ];
    for (const tool of tools) {
      try {
        void Promise.resolve(
          context.registerTool(tool, { signal: abort.signal }),
        ).catch(console.warn);
      } catch (e) {
        console.warn(e);
      }
    }
    return () => abort.abort();
  }, []);
  function backup(score?: Score) {
    if (exporting || restoring || checkingBackup) return;
    if ((score ? [score] : scores).some((s) => hasUnsavedDraft(s.id))) {
      toast.error(
        "请先保存或处理当前窗口的笔记、编排和识别草稿，再导出已保存的内容。",
      );
      return;
    }
    setExportTarget({
      scoreId: score?.id,
      pending: queue.current.catch(() => {}),
    });
  }
  async function inspectBackup(file?: File) {
    if (!file || restoring || checkingBackup || exporting) return;
    setCheckingBackup(true);
    setRestoreError("");
    const tid = toast.loading("正在检查备份，现有曲谱会保留…");
    try {
      const { inspectPersonalBackup, describePracticeBackup, restorePracticeBackup } =
        await import("@/lib/backup-browser");
      const { manifest, file: libraryFile, practice } = await inspectPersonalBackup(file);
      setRestoreTarget({
        file: libraryFile,
        name: file.name,
        practice: practice && {
          summary: describePracticeBackup(practice),
          enabled: true,
          restore: restored => restorePracticeBackup(practice, restored),
        },
        scores: manifest.scores.length,
        pages: manifest.scores.reduce((n, s) => n + s.pages.length, 0),
        fingerings: manifest.fingerings?.length ?? 0,
        segments: manifest.scores.reduce((n, s) => n + (s.practiceSegments?.length ?? 0), 0),
      });
      toast.dismiss(tid);
    } catch (e) {
      toast.error((e as Error).message, { id: tid });
    } finally {
      setCheckingBackup(false);
    }
  }
  async function recoverBackup() {
    if (!restoreTarget || restoring) return;
    if (!restoreTarget.scores && !restoreTarget.fingerings && restoreTarget.practice) {
      const result = restoreTarget.practice.restore([]);
      if (result.warning) toast.warning(result.message, { duration: 12000 });
      else toast.success(result.message);
      setRestoreTarget(null);
      return;
    }
    setRestoring(true);
    setRestoreError("");
    const tid = toast.loading("正在恢复原谱和编排，请保持页面打开…");
    const task = queue.current
      .catch(() => {})
      .then(async () => {
        const result = await api<{
          scores: Score[];
          restoredFingerings: number;
          skippedFingerings: number;
        }>("/api/backups", {
          method: "POST",
          headers: { "Content-Type": "application/zip" },
          body: restoreTarget.file,
        });
        const restored = result.scores.map(normalizeScore);
        for (const score of restored) persisted.current.add(score.id);
        ref.current = [...restored, ...ref.current];
        setScores(ref.current);
        setRestoreTarget(null);
        setFilter("all");
        setQuery("");
        setView("library");
        toast.success(
          "已恢复 " +
            restored.length +
            " 份曲谱、" +
            result.restoredFingerings +
            " 个收藏指型" +
            (result.skippedFingerings ? "；相同指型已保留原收藏" : ""),
          { id: tid },
        );
        if (restoreTarget.practice?.enabled) {
          // The library copies are already committed. Never invite a second
          // library import when only this browser's storage is full.
          try {
            const { warning, message } = restoreTarget.practice.restore(restored);
            if (warning) toast.warning(message, { duration: 12000 });
            else toast.success(message);
          } catch {
            toast.warning("曲谱已恢复，浏览器未能完整写入练习数据。请保留原备份。", { duration: 12000 });
          }
        }
      });
    queue.current = task;
    try {
      await task;
    } catch (e) {
      const message = (e as Error).message;
      setRestoreError(message);
      toast.error(message, { id: tid });
    } finally {
      setRestoring(false);
    }
  }
  const selected = scores.find((s) => s.id === active);
  const favorites = view === "favorites";
  const collection = favorites ? scores.filter((score) => score.favorite) : scores;
  const visible = collection
    .filter(
      (s) =>
        (filter === "all" || s.status === filter) &&
        [s.title, s.artist, ...s.tags]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) =>
      sort === "title"
        ? a.title.localeCompare(b.title, "zh-CN")
        : sort === "added"
          ? b.createdAt - a.createdAt
          : b.lastOpened - a.lastOpened || b.createdAt - a.createdAt,
    );
  const reading = view === "reader" && !!selected;
  const browserOnly = !!restoreTarget?.practice && !restoreTarget.scores && !restoreTarget.fingerings;
  const backupBusy = loading || exporting || checkingBackup || restoring;
  function navigateLibrary(destination: string) {
    setLabFromReader(false);
    setView(destination);
    setFilter("all");
    setQuery("");
    window.scrollTo(0, 0);
  }

  return (
    <SidebarProvider
      style={{ "--sidebar-width": "212px" } as React.CSSProperties}
    >
      {!reading && (
        <LibraryNav view={view} scores={scores} onNavigate={navigateLibrary} />
      )}
      <main className={reading ? "room-main room-reading" : "room-main"}>
        {view === "lab" && (
          <header className="lab-navigation">
            <SidebarTrigger aria-label="打开导航" />
            弦间
          </header>
        )}
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button onClick={() => void load()}>
              <RefreshCw size={15} />
              重试
            </button>
          </div>
        )}
        {selected && (reading || (view === "lab" && labFromReader)) && (
          <Reader
            key={selected.id}
            visible={reading}
            suspended={!!deleteTarget || exporting}
            score={selected}
            resume={resume}
            onSaveSegments={saveSegments(selected)}
            notes={notes.editor(selected)}
            onPatch={update}
            onBack={() => setView(libraryOrigin)}
            backLabel={libraryOrigin === "guide" ? "返回使用指南" : libraryOrigin === "practice" ? "返回练习中心" : "返回曲谱库"}
            onLab={() => {
              setLabFromReader(true);
              setView("lab");
              window.scrollTo(0, 0);
            }}
            onExport={backup}
            onDelete={() => requestDelete(selected)}
            recognitionDraft={recognitionDrafts[selected.id]}
            onRecognitionDraft={(draft, expectedId) =>
              setRecognitionDrafts((old) => {
                if (expectedId && old[selected.id]?.id !== expectedId)
                  return old;
                const next = { ...old };
                if (draft) next[selected.id] = draft;
                else delete next[selected.id];
                return next;
              })
            }
            arrangementDraft={arrangementDrafts[selected.id]}
            onArrangementDraft={(draft, expected) =>
              setArrangementDrafts((old) => {
                if (
                  expected &&
                  JSON.stringify(old[selected.id]) !== JSON.stringify(expected)
                )
                  return old;
                const next = { ...old };
                if (draft) next[selected.id] = draft;
                else delete next[selected.id];
                return next;
              })
            }
          />
        )}
        {reading ? null : view === "lab" ? (
          <ChordLab
            score={selected && {
              ...selected,
              arrangement: arrangementDrafts[selected.id] ?? selected.arrangement,
            }}
            onBackToScore={selected ? () => {
              if (!labFromReader) setResume(false);
              setLabFromReader(false);
              setView("reader");
              window.scrollTo(0, 0);
            } : undefined}
          />
        ) : view === "practice" || view === "guide" ? (
          <Suspense fallback={<div className="library-page" role="status">正在读取…</div>}>
            {view === "practice" ? (
              <PracticeCenter scores={scores} loading={loading}
                onOpen={score => openScore(score, true)}
                onGuide={() => navigateLibrary("guide")}
                onBackup={() => backup()} busy={backupBusy} />
            ) : (
              <StartGuide scores={scores} loading={loading}
                onDemo={score => openScore(score, "guided")}
                onImport={() => setImporting(true)} onTune={() => setTuning(true)}
                onPractice={() => navigateLibrary("practice")}
                onBackup={() => backup()} onRecover={() => backupInput.current?.click()}
                busy={backupBusy} />
            )}
          </Suspense>
        ) : (
          <div className="library-page">
            <header className="library-heading">
              <div className="library-title">
                <SidebarTrigger className="mobile-trigger" aria-label="打开导航" />
                <h1>{favorites ? "我的收藏" : "我的曲谱"}</h1>
                <span aria-live="polite">
                  {loading ? "读取中…" : collection.length + " 份"}
                </span>
              </div>
              <div className="library-backups">
                <button type="button" onClick={() => setTuning(true)} aria-haspopup="dialog">
                  <AudioLines size={16} />调音器
                </button>
                <button disabled={backupBusy} onClick={() => backup()}
                  title="导出整个曲谱库，包括未收藏的曲谱">
                  <Download size={16} />
                  {exporting ? "正在导出…" : "导出备份"}
                </button>
                <button disabled={backupBusy} onClick={() => backupInput.current?.click()}>
                  <Upload size={16} />
                  {checkingBackup ? "正在检查…" : restoring ? "正在恢复…" : "恢复备份"}
                </button>
              </div>
              <button
                className="button primary"
                disabled={loading}
                onClick={() => setImporting(true)}
              >
                <Plus size={18} />
                导入曲谱
              </button>
            </header>
            {!favorites && (
              <LibraryFeature scores={scores} loading={loading} onOpen={openScore} tuning={tuning} />
            )}
            <div className="library-controls">
              <Tabs value={filter} onValueChange={setFilter}>
                <TabsList variant="line" aria-label="练习状态筛选">
                  <TabsTrigger value="all">全部曲谱</TabsTrigger>
                  {Object.entries(statusLabels).map(([status, label]) => (
                    <TabsTrigger key={status} value={status}>{label}</TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              <label className="library-search">
                <Search size={17} />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索曲名、作者、标签"
                  aria-label="搜索曲谱"
                />
              </label>
              <Choice
                label="曲谱排序"
                value={sort}
                onChange={setSort}
                options={[
                  { value: "recent", label: "最近打开" },
                  { value: "added", label: "最近添加" },
                  { value: "title", label: "曲名排序" },
                ]}
              />
              <div className="library-layout" role="group" aria-label="曲库布局">
                <button
                  aria-pressed={layout === "cards"}
                  title="卡片视图"
                  aria-label="卡片视图"
                  onClick={() => setLayout("cards")}
                >
                  <LayoutGrid size={17} />
                </button>
                <button
                  aria-pressed={layout === "list"}
                  title="列表视图"
                  aria-label="列表视图"
                  onClick={() => setLayout("list")}
                >
                  <List size={18} />
                </button>
              </div>
            </div>
            <section
              className={"library-scores library-" + layout}
              aria-label={visible.length + " 份曲谱"}
              aria-busy={loading}
            >
              {visible.map((score) => (
                <LibraryEntry
                  key={score.id}
                  score={score}
                  loading={loading}
                  deleting={deleting}
                  hasNoteDraft={!!notes.active[score.id]}
                  onOpen={() => openScore(score)}
                  hasArrangementDraft={!!arrangementDrafts[score.id]}
                  onOpenSegment={segment => openScore(score, segment)}
                  onSaveSegments={saveSegments(score)}
                  onDelete={() => requestDelete(score)}
                  onFavorite={() =>
                    void update(score.id, { favorite: !score.favorite }).catch(
                      (e) => toast.error(e.message),
                    )
                  }
                />
              ))}
            </section>
            {!visible.length && !loading && (
              <div className="empty-state">
                <FolderHeart size={35} />
                <h3>
                  {query || filter !== "all"
                    ? "没有符合条件的曲谱"
                    : favorites ? "还没有收藏曲谱" : "这里还没有曲谱"}
                </h3>
                <p>
                  {query || filter !== "all"
                    ? "试试其他曲名、作者、标签，或清除筛选条件。"
                    : favorites
                      ? "点击曲谱旁的爱心，就会收进这里。"
                      : "导入图片或 PDF，也可以从备份恢复曲谱。"}
                </p>
                {query || filter !== "all" || favorites ? (
                  <button
                    className="button secondary-button"
                    onClick={() => navigateLibrary(query || filter !== "all" ? view : "library")}
                  >
                    {query || filter !== "all" ? "清除筛选" : "查看全部曲谱"}
                  </button>
                ) : null}
              </div>
            )}
          </div>
        )}
      </main>
      {tuning && <ListeningRoom close={() => setTuning(false)}/>}
      {exportTarget && (
        <BackupExportDialog
          {...exportTarget}
          onClose={() => setExportTarget(null)}
        />
      )}
      <input
        ref={backupInput}
        type="file"
        accept=".zip,application/zip"
        className="sr-only"
        aria-label="选择曲谱备份 ZIP"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          void inspectBackup(file);
        }}
      />
      <AlertDialog
        open={!!restoreTarget}
        onOpenChange={(open) => {
          if (!open && !restoring) setRestoreTarget(null);
        }}
      >
        <AlertDialogContent className="restore-preview">
          <AlertDialogHeader>
            <AlertDialogTitle>{browserOnly ? "恢复浏览器练习数据？" : "从备份恢复曲谱？"}</AlertDialogTitle>
            <AlertDialogDescription>
              {browserOnly ? restoreTarget?.name + " 只包含自编节奏型和每日目标。" : <>
              {restoreTarget?.name} 包含 {restoreTarget?.scores} 份曲谱、
              {restoreTarget?.pages} 页原谱
              {restoreTarget?.segments ? "、" + restoreTarget.segments + " 个命名练习段" : ""}
              {restoreTarget?.fingerings
                ? "，以及 " + restoreTarget.fingerings + " 个收藏指型"
                : ""}
              。
              恢复会新增曲谱副本，保留现有曲谱和相同指型的收藏。
              </>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {restoreTarget?.practice && (
            <label className="restore-practice">
              <input type="checkbox" disabled={restoring || browserOnly}
                checked={restoreTarget.practice.enabled}
                onChange={event => {
                  const enabled = event.target.checked;
                  setRestoreTarget(old => old?.practice
                    ? { ...old, practice: { ...old.practice, enabled } } : old);
                }} />
              <span><strong>在此浏览器恢复练习数据</strong>
                {restoreTarget.practice.summary}
                <small>{!browserOnly && "记录会关联新副本。重复导入会重复统计。"}同名节奏型内容相同则跳过，不同则改名。保留已设置的每日目标。</small>
              </span>
            </label>
          )}
          {restoreError && (
            <p className="form-error" role="alert">
              {restoreError}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={restoring}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={restoring}
              onClick={(e) => {
                e.preventDefault();
                void recoverBackup();
              }}
            >
              {restoring ? "正在恢复…" : "确认恢复备份"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        onImported={(s) => {
          persisted.current.add(s.id);
          ref.current = [s, ...ref.current];
          setScores(ref.current);
          setFilter("all");
          setQuery("");
          setView("library");
        }}
      />
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除「{deleteTarget?.title}」？</AlertDialogTitle>
            <AlertDialogDescription>
              将一并删除原文件、批注、练习笔记、编排及此浏览器内该曲的练习与评分记录，无法撤销。
              {deleteTarget && hasUnsavedDraft(deleteTarget.id)
                ? "未保存的笔记、编排和识别草稿也会删除。"
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && (
            <p className="form-error" role="alert">
              {deleteError}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>保留曲谱</AlertDialogCancel>
            <AlertDialogAction
              className="delete-confirm-button"
              disabled={deleting}
              onClick={(e) => {
                e.preventDefault();
                void removeScore();
              }}
            >
              {deleting ? "正在删除…" : "确认删除曲谱"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Toaster
        position="bottom-right"
        offset={reading ? { bottom: 80 } : undefined}
        mobileOffset={reading ? { bottom: 174 } : undefined}
        richColors
        closeButton
      />
    </SidebarProvider>
  );
}
