"use client";

import { useMemo } from "react";
import {
  ArrowRight, AudioLines, BookOpen, FileText, Guitar, HardDrive,
  Heart, History, Music2, NotebookPen, Trash2, ChartNoAxesColumn, BookOpenText,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from "@/components/ui/sidebar";
import { pageUrl, statusLabels, type Score } from "@/lib/models";
import { readPracticePosition, type PracticePosition } from "@/lib/practice-position";
import Metronome from "./metronome";
import PracticeSegments from "./practice-segments";
import type { PracticeSegment, SaveSegments } from "@/lib/practice-segments";

export function LibraryNav({
  view, scores, onNavigate,
}: {
  view: string;
  scores: Score[];
  onNavigate: (view: string) => void;
}) {
  const { setOpenMobile } = useSidebar();
  const sections = [
    { id: "library", label: "我的曲谱", icon: BookOpen, count: scores.length },
    { id: "favorites", label: "我的收藏", icon: Heart,
      count: scores.filter((s) => s.favorite).length },
    { id: "practice", label: "练习中心", icon: ChartNoAxesColumn },
    { id: "lab", label: "和弦实验室", icon: Guitar },
    { id: "guide", label: "使用指南", icon: BookOpenText },
  ];
  return (
    <Sidebar className="room-sidebar">
      <SidebarHeader className="brand library-brand">
        <span className="brand-mark"><AudioLines size={23} /></span>
        <div><strong>弦间</strong><span>GUITAR ROOM</span></div>
      </SidebarHeader>
      <SidebarContent className="nav-content">
        <SidebarMenu>
          {sections.map(({ id, label, icon: Icon, count }) => (
            <SidebarMenuItem key={id}>
              <SidebarMenuButton
                className="nav-button"
                isActive={view === id}
                aria-label={label}
                onClick={() => {
                  setOpenMobile(false);
                  onNavigate(id);
                }}
              >
                <Icon size={19} />
                {label}
                {count !== undefined && <span className="nav-count">{count}</span>}
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarContent>
      <SidebarFooter className="sidebar-footer library-local">
        <HardDrive size={18} />
        <span>曲谱与笔记保存在本机</span>
      </SidebarFooter>
    </Sidebar>
  );
}

// A marker belongs to a practice session, independent of the last score browsed.
function featuredScore(scores: Score[], loading: boolean) {
  let practice: { score: Score; position: PracticePosition } | undefined;
  let latest = scores[0];
  for (const score of scores) {
    if (score.lastOpened > latest.lastOpened) latest = score;
    if (loading || typeof window === "undefined") continue;
    const position = readPracticePosition(score);
    if (position && (!practice || position.at > practice.position.at))
      practice = { score, position };
  }
  return practice ?? { score: latest, position: undefined };
}

export function GuitarRosette() {
  return (
    <svg className="library-rosette" viewBox="0 0 512 240" fill="none" aria-hidden>
      <g transform="rotate(-11 340 124)">
        <circle cx="340" cy="124" r="147" fill="#ffffff" opacity=".035" />
        <circle cx="340" cy="124" r="90" fill="#1c2b23" />
        <g stroke="#d6bf8d" opacity=".72">
          {[90, 95, 100, 114, 117, 124].map((r) => (
            <circle key={r} cx="340" cy="124" r={r} strokeWidth={r === 95 ? 3 : 1} />
          ))}
          <circle cx="340" cy="124" r="107" strokeWidth="8" strokeDasharray="2 5" />
        </g>
        <path d="M0 76H215V172H0" fill="#242e26" />
        <g stroke="#d3bf99">
          {[48, 96, 140, 180, 214].map((x) => (
            <path key={x} d={`M${x} 76v96`} opacity=".34" strokeWidth="2" />
          ))}
          {[89, 103, 117, 131, 145, 159].map((y, index) => (
            <path key={y} d={`M0 ${y}H550`} strokeWidth={0.8 + index * 0.22} />
          ))}
        </g>
      </g>
    </svg>
  );
}

export function LibraryFeature({
  scores, loading, onOpen, tuning,
}: {
  scores: Score[];
  loading: boolean;
  tuning: boolean;
  onOpen: (score: Score, resume: boolean) => void;
}) {
  const { score, position } = useMemo(() => featuredScore(scores, loading), [scores, loading]);
  const demo = score?.demoId !== undefined && !score.lastOpened;
  const reminder = score?.note.trim().split(/\r?\n/).filter(Boolean).at(-1);
  return (
    <section className="library-feature" aria-label="练习">
      {score && (
        <div className="library-banner">
          <GuitarRosette />
          <div className="library-feature-copy">
            <small>
              {demo ? <Music2 size={15} /> : <History size={15} />}
              {position ? "上次练到" : demo ? "原创示范" : "最近打开"}
            </small>
            <h2 title={score.title}>{score.title}</h2>
            <p>
              {position?.label ?? [
                demo ? score.tags[0] : "第 " + (score.lastPage + 1) + " 页",
                score.key + " 调", "Capo " + score.capo,
              ].filter(Boolean).join("  ·  ")}
            </p>
            {reminder && (
              <p className="library-reminder">
                <NotebookPen size={14} /><span>{reminder}</span>
              </p>
            )}
          </div>
          <button
            className="button light"
            onClick={() => onOpen(score, !!position)}
            disabled={loading}
          >
            {position ? "继续练习" : demo ? "打开练习谱" : "打开曲谱"}
            <ArrowRight size={17} />
          </button>
        </div>
      )}
      <Metronome paused={tuning}/>
    </section>
  );
}

export function LibraryEntry({
  score, hasNoteDraft, loading, deleting, onOpen, onDelete, onFavorite,
  onOpenSegment, onSaveSegments, hasArrangementDraft,
}: {
  score: Score;
  hasNoteDraft: boolean;
  loading: boolean;
  deleting: boolean;
  onOpen: () => void;
  onDelete: () => void;
  onFavorite: () => void;
  onOpenSegment: (segment: PracticeSegment) => void;
  onSaveSegments: SaveSegments;
  hasArrangementDraft: boolean;
}) {
  const page = score.pages[0];
  const pdf = page.type === "application/pdf";
  const demo = score.demoId !== undefined;
  const label = demo ? "原创示范" : pdf ? "PDF" : "图片谱";
  return (
    <article className="library-entry">
      <button
        className="library-open"
        disabled={loading}
        onClick={onOpen}
        aria-label={"打开" + score.title}
      >
        <span className="library-cover" data-demo={score.demoId} aria-hidden>
          {pdf ? (
            <FileText size={46} strokeWidth={1.3} />
          ) : (
            // Source pages are local files or the bundled original studies.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pageUrl(page)} loading="lazy" alt="" />
          )}
          <span>{label}{demo && score.tags[0] ? " · " + score.tags[0] : ""}</span>
        </span>
        <span className="library-entry-name">
          <strong title={score.title}>{score.title}</strong>
          <span className={hasNoteDraft ? "library-unsaved" : ""}>
            {hasNoteDraft ? "有未保存的笔记" : score.artist || score.tags[0] || label}
          </span>
        </span>
        <span className="library-entry-details">
          <span className="library-status" data-status={score.status}>
            {statusLabels[score.status]}
          </span>
          <span>{score.key} 调 · {score.pages.length} 页</span>
        </span>
        <span className="library-entry-link">打开 <ArrowRight size={15} /></span>
      </button>
      {!!score.practiceSegments?.length && (
        <PracticeSegments score={score} mode="all" onApply={onOpenSegment}
          onSave={onSaveSegments} disabled={loading || deleting}
          hasArrangementDraft={hasArrangementDraft} />
      )}
      <div className="library-entry-tools">
        <button
          aria-label={(score.favorite ? "取消收藏" : "收藏") + score.title}
          title={score.favorite ? "取消收藏" : "收藏"}
          aria-pressed={score.favorite}
          onClick={onFavorite}
          disabled={loading}
        >
          <Heart size={18} fill={score.favorite ? "currentColor" : "none"} />
        </button>
        <button
          title="删除曲谱"
          disabled={loading || deleting}
          onClick={onDelete}
          aria-label={"删除曲谱：" + score.title}
        >
          <Trash2 size={16} />
        </button>
      </div>
    </article>
  );
}
