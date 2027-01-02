import JSZip from "jszip";
import {
  BACKUP_MANIFEST,
  BACKUP_PRACTICE,
  BACKUP_MAX_BYTES,
  FILE_MAX_BYTES,
  MANIFEST_MAX_BYTES,
  MAX_BACKUP_FILES,
  MAX_BACKUP_FINGERINGS,
  MAX_BACKUP_SCORES,
  backupFingeringSchema,
  parseBackup,
  type BackupFingering,
} from "./backup";
import { collectPracticeBackup, type PracticeBackup } from "./backup-practice";
import { DEMOS, normalizeScore, type Score, type ScoreLibrary } from "./models";

export type ExportScope =
  | { kind: "library"; includePractice?: boolean }
  | { kind: "personal"; id: string; includePractice?: boolean }
  | { kind: "share"; id: string };

type Snapshot = { scores: Score[]; fingerings: BackupFingering[]; practice?: PracticeBackup };

// Both the preview and the final check must query the local service. The
// library shown in this tab can be older than edits made in another tab.
export async function readExportSnapshot(
  scope: ExportScope,
  read: <T>(url: string, init?: RequestInit) => Promise<T>,
): Promise<Snapshot> {
  const [library, fingerings] = await Promise.all([
    read<ScoreLibrary | Score[]>("/api/scores", { cache: "no-store" }),
    scope.kind === "share"
      ? []
      : read<BackupFingering[]>("/api/fingerings", { cache: "no-store" }),
  ]);
  const saved = Array.isArray(library) ? library : library.scores;
  const dismissed = Array.isArray(library) ? [] : library.dismissedDemoIds;
  const ids = new Set(saved.map((score) => score.id));
  const scores = [
    ...saved,
    ...DEMOS.filter((s) => !ids.has(s.id) && !dismissed.includes(s.id)),
  ].filter((s) => scope.kind === "library" || s.id === scope.id);
  if (scope.kind !== "library" && !scores.length)
    throw new Error("这份曲谱已从本机曲谱库删除，无法导出。");
  if (!scores.length && !fingerings.length && !(scope.kind === "library" && scope.includePractice))
    throw new Error("曲谱库和收藏指型都是空的。勾选练习数据可单独备份自编节奏型和每日目标。");
  if (scores.length > MAX_BACKUP_SCORES)
    throw new Error("每包最多 100 份曲谱，请从阅读器分别导出单谱。");
  if (fingerings.length > MAX_BACKUP_FINGERINGS)
    throw new Error("收藏指型超过 1000 个，无法生成可恢复的个人备份。");
  const sorted = scores.map(normalizeScore).sort((a, b) => a.id.localeCompare(b.id));
  return {
    scores: sorted,
    fingerings: backupFingeringSchema.array().parse(fingerings)
      .sort((a, b) => a.id.localeCompare(b.id)),
    ...(scope.kind !== "share" && scope.includePractice && {
      practice: collectPracticeBackup(sorted),
    }),
  };
}

// Use an allowlist so future private fields cannot silently enter shared ZIPs.
function sharedScore(source: Score): Score {
  const pages = new Map(source.pages.map((p, i) => [p.id, "page-" + (i + 1)]));
  const files = new Map<string, string>();
  const arrangement = source.arrangement;
  return {
    id: "shared-score",
    title: source.title,
    artist: source.artist,
    key: source.key,
    capo: source.capo,
    tuning: source.tuning,
    tags: [],
    status: "planned",
    favorite: false,
    note: "",
    annotations: [],
    createdAt: 0,
    updatedAt: 0,
    lastOpened: 0,
    lastPage: 0,
    pages: source.pages.map((p) => {
      if (p.fileId && !files.has(p.fileId))
        files.set(p.fileId, "original-" + (files.size + 1));
      const fileId = p.fileId && files.get(p.fileId);
      const ext = p.type === "application/pdf" ? "pdf" : p.type.slice(6);
      return {
        id: pages.get(p.id)!,
        fileId,
        name: fileId ? fileId + "." + ext : "原创练习谱",
        demo: p.demo,
        rotation: p.rotation,
        pdfPage: p.pdfPage,
        type: p.type,
      };
    }),
    arrangement: arrangement && {
      ...arrangement,
      sections: arrangement.sections.map((section) => ({
        ...section,
        bars: section.bars.map((bar) => ({
          ...bar,
          pageId: bar.pageId ? pages.get(bar.pageId) : undefined,
        })),
      })),
    },
  };
}

export async function prepareExport(
  scope: ExportScope,
  read: Parameters<typeof readExportSnapshot>[1],
) {
  const snapshot = await readExportSnapshot(scope, read);
  const share = scope.kind === "share";
  const files: { id: string; path: string }[] = [];
  const scores = snapshot.scores.map((source) => {
    const score = share ? sharedScore(source) : source;
    const backupFiles: Record<string, string> = {};
    score.pages.forEach((p, i) => {
      if (!p.fileId || backupFiles[p.fileId]) return;
      const name = p.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
      const path = score.id + "/" + p.fileId + "-" + name;
      backupFiles[p.fileId] = path;
      files.push({ id: source.pages[i].fileId!, path });
    });
    // Empty lists can still round-trip through readers of the v2 format.
    return {
      ...score,
      practiceSegments: score.practiceSegments?.length ? score.practiceSegments : undefined,
      backupFiles,
    };
  });
  if (files.length > MAX_BACKUP_FILES)
    throw new Error("原件超过 1000 个，请从阅读器分别导出单谱。");
  const segments = scores.reduce((n, s) => n + (s.practiceSegments?.length ?? 0), 0);
  const practice = snapshot.practice && new TextEncoder().encode(JSON.stringify(snapshot.practice));
  if (practice && practice.length > MANIFEST_MAX_BYTES)
    throw new Error("练习数据超过 8 MiB，请从阅读器分别导出单谱。");
  const manifest = new TextEncoder().encode(JSON.stringify({
    format: "xianjian-backup",
    version: practice ? 4 : segments ? 3 : 2,
    exportedAt: new Date().toISOString(),
    scores,
    fingerings: snapshot.fingerings,
  }));
  if (manifest.length > MANIFEST_MAX_BYTES)
    throw new Error("曲谱与笔记清单超过 8 MiB，请从阅读器分别导出单谱。");
  return {
    scope,
    snapshot,
    files,
    manifest,
    practice,
    title: scope.kind === "library" ? "曲谱库" : scores[0].title,
    counts: {
      scores: scores.length,
      originals: files.length,
      notes: scores.filter((s) => s.note.length > 0).length,
      annotations: scores.reduce((n, s) => n + s.annotations.length, 0),
      fingerings: snapshot.fingerings.length,
      arrangements: scores.filter((s) => s.arrangement).length,
      ...(segments ? { segments } : {}),
    },
  };
}

export type ExportPreview = Awaited<ReturnType<typeof prepareExport>>;

export async function buildVerifiedExport(
  preview: ExportPreview,
  read: Parameters<typeof readExportSnapshot>[1],
  readOriginal: (id: string) => Promise<Uint8Array>,
) {
  const zip = new JSZip();
  zip.file(BACKUP_MANIFEST, preview.manifest);
  if (preview.scope.kind !== "share" && preview.practice)
    zip.file(BACKUP_PRACTICE, preview.practice);
  zip.file("阅读说明.txt", preview.scope.kind === "share"
    ? "在弦间曲谱库选择「恢复备份」即可导入这份分享谱。含原谱及已保存的编排，不含应用内批注、练习笔记、命名练习段、收藏指型和浏览器练习数据。"
    : "在弦间曲谱库选择「恢复备份」。曲谱会恢复为副本，已有相同指型保留原内容。个人备份包含所选曲谱的原谱、批注、笔记、命名练习段、已保存编排及全库收藏指型和备注。请妥善保管。" +
      (preview.practice ? "本包还包含练习记录、评分摘要、自编节奏型和每日目标。请使用弦间 1.0.0 或更高版本恢复。" : ""));
  let size = preview.manifest.length + (preview.practice?.length ?? 0);
  const tooLarge = "备份超过 200 MiB，请从阅读器分别导出单谱。";
  for (const file of preview.files) {
    const bytes = await readOriginal(file.id);
    if (bytes.length > FILE_MAX_BYTES)
      throw new Error("单份原件超过 20 MiB，无法生成可恢复的备份。");
    size += bytes.length;
    if (size > BACKUP_MAX_BYTES) throw new Error(tooLarge);
    zip.file(file.path, bytes);
  }
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
  if (bytes.length > BACKUP_MAX_BYTES) throw new Error(tooLarge);
  await parseBackup(bytes);
  // Files are immutable. Re-read metadata, membership and all exported
  // fingering records after the expensive ZIP generation and restore check.
  const latest = await readExportSnapshot(preview.scope, read);
  if (JSON.stringify(latest) !== JSON.stringify(preview.snapshot))
    throw new Error("曲谱、指型或练习数据在导出期间有变化。本次未下载，请重新核对后再导出。");
  return bytes;
}
