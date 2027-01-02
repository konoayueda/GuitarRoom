"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { ExportPreview, ExportScope } from "@/lib/backup-export";
import { describePracticeBackup } from "@/lib/backup-practice";
import { api, downloadBlob } from "./room-controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

export default function BackupExportDialog({
  scoreId,
  pending,
  onClose,
}: {
  scoreId?: string;
  pending: Promise<unknown>;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<ExportScope>(
    scoreId ? { kind: "share", id: scoreId } : { kind: "library" },
  );
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const share = scope.kind === "share";

  useEffect(() => {
    let active = true;
    async function prepare() {
      try {
        await pending;
        const { prepareExport } = await import("@/lib/backup-export");
        if (!active) return;
        const result = await prepareExport(scope, api);
        if (active) setPreview(result);
      } catch (e) {
        if (active) setError((e as Error).message);
      }
    }
    void prepare();
    return () => {
      active = false;
    };
  }, [pending, scope]);

  function select(next: ExportScope) {
    setPreview(null);
    setError("");
    setScope(next);
  }

  async function download() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      const { buildVerifiedExport } = await import("@/lib/backup-export");
      const bytes = await buildVerifiedExport(preview, api, async (id) => {
        const response = await fetch("/api/files/" + id, { cache: "no-store" });
        if (!response.ok)
          throw new Error("未能读取曲谱原件，请检查曲谱是否仍在库中。");
        return new Uint8Array(await response.arrayBuffer());
      });
      downloadBlob(
        new Blob([bytes as BlobPart], { type: "application/zip" }),
        "弦间-" + preview.title + (share ? "-分享.zip" : "-个人备份.zip"),
      );
      toast.success(share ? "分享谱已导出" : "个人备份已导出");
      onClose();
    } catch (e) {
      setPreview(null);
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{scoreId ? "导出这份曲谱" : "备份整个曲谱库"}</DialogTitle>
          <DialogDescription>
            只打包已保存的内容，排除草稿、设备设置和音频。可在「恢复备份」中导入副本。
          </DialogDescription>
        </DialogHeader>
        {scoreId && (
          <fieldset
            className="flex flex-wrap gap-x-5 gap-y-2 text-sm"
            disabled={busy}
          >
            <legend className="sr-only">导出用途</legend>
            {(["share", "personal"] as const).map((kind) => (
              <label key={kind} className="flex cursor-pointer items-center gap-2">
                <input
                  className="accent-primary"
                  type="radio"
                  name="export-scope"
                  checked={kind === scope.kind}
                  onChange={() => select({ kind, id: scoreId })}
                />
                {kind === "share" ? "分享这份谱" : "个人备份"}
              </label>
            ))}
          </fieldset>
        )}
        <p className="text-sm leading-relaxed">
          {share
            ? "保留原谱、曲名、作者和已保存的编排。移除应用内笔记、批注、标签、收藏指型、命名练习段、练习记录和原文件名。分享前请检查原件及歌词中有无私人信息。"
            : "包含原谱、已保存的编排、命名练习段、练习笔记、批注、标签和阅读进度，以及全库收藏指型和指型备注。请妥善保管个人备份。"}
        </p>
        {scope.kind !== "share" && (
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm">
            <input
              type="checkbox"
              className="mt-1 accent-primary"
              checked={!!scope.includePractice}
              disabled={busy}
              onChange={e => select({ ...scope, includePractice: e.currentTarget.checked })}
            />
            <span>
              <strong className="block">包含当前浏览器的练习数据</strong>
              <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                {scoreId ? "本曲" : "所选曲谱"}的日常记录、专项训练与评分摘要，以及全部自编节奏型和每日目标。需要弦间 1.0.0 或更高版本恢复。
              </span>
            </span>
          </label>
        )}
        <div aria-live="polite" className="rounded-lg bg-secondary p-4 text-sm">
          {error ? (
            <p className="form-error" role="alert">{error}</p>
          ) : preview ? (
            <>
              <strong className="block wrap-anywhere">
                {scoreId ? preview.title : "整个曲谱库（含可见示范谱）"}
              </strong>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                {[
                  ["曲谱", preview.counts.scores],
                  ["原件", preview.counts.originals],
                  ["编排", preview.counts.arrangements],
                  ["命名练习段", preview.counts.segments ?? 0],
                  ["练习笔记", preview.counts.notes],
                  ["批注", preview.counts.annotations],
                  ["收藏指型", preview.counts.fingerings],
                ].map(([label, count]) => (
                  <div key={label} className="flex justify-between gap-1">
                    <dt>{label}</dt>
                    <dd className="font-medium tabular-nums">{count}</dd>
                  </div>
                ))}
              </dl>
              {preview.snapshot.practice && (
                <p className="mt-3 border-t pt-3 text-xs leading-relaxed">
                  {describePracticeBackup(preview.snapshot.practice)}
                </p>
              )}
              {!preview.snapshot.practice && preview.counts.segments && (
                <p className="mt-3 text-xs">含练习段的备份请使用弦间 0.3.0 或更高版本恢复。</p>
              )}
              {preview.snapshot.scores.some((s) => s.pages.some((p) => p.demo !== undefined)) && (
                <p className="mt-3 text-xs">示范谱使用弦间内置谱页，不计入原件。</p>
              )}
            </>
          ) : "正在读取本机最新记录…"}
        </div>
        <DialogFooter>
          <button className="button secondary-button" onClick={onClose} disabled={busy}>
            取消
          </button>
          {error ? (
            <button className="button primary" onClick={() => select({ ...scope })}>
              重新核对
            </button>
          ) : (
            <button className="button primary" onClick={download} disabled={!preview || busy}>
              {busy ? "正在打包并校验…" : share ? "下载分享谱" : "下载个人备份"}
            </button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
