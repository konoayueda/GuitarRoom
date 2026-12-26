import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildVerifiedExport,
  prepareExport,
  type ExportScope,
} from "../lib/backup-export";
import { parseBackup, planBackupRestore, MANIFEST_MAX_BYTES } from "../lib/backup";
import { DEMOS, type Score, type ScoreLibrary } from "../lib/models";
import { EMPTY_ARRANGEMENT } from "../lib/arrangement";

const pdf = new TextEncoder().encode("%PDF-1.7\n");
const personal = { kind: "personal", id: "private-score" } as const;
const share = { kind: "share", id: personal.id } as const;

function fixture() {
  const score: Score = {
    ...DEMOS[0],
    id: personal.id,
    demoId: undefined,
    title: "演奏曲",
    tags: ["private-tag"],
    pages: [2, 1].map((pdfPage) => ({
      id: "private-page-" + pdfPage,
      fileId: "private-file",
      name: "private-name.pdf",
      type: "application/pdf",
      pdfPage,
      rotation: 90,
    })),
    favorite: true,
    status: "mastered",
    createdAt: 23,
    updatedAt: 170,
    lastOpened: 456,
    lastPage: 1,
    note: "private-note",
    annotations: [{
      id: "a",
      pageId: "private-page-2",
      x: 0, y: 0, w: 1, h: 1,
      text: "private-annotation",
    }],
    arrangement: {
      ...EMPTY_ARRANGEMENT,
      sections: [{
        id: "s",
        repeat: 1,
        label: "主歌",
        bars: [{
          id: "b",
          pageId: "private-page-1",
          events: [{ id: "e", chord: null, durationTicks: 96 }],
          lyrics: [{ tick: 0, verse: 0, text: "保留的歌词" }],
        }],
      }],
    },
  };
  const library: ScoreLibrary = {
    scores: [score, { ...DEMOS[0], title: "改名示范谱" }],
    dismissedDemoIds: [DEMOS[1].id],
  };
  const fingerings = [{
    id: "shape",
    name: "Am",
    note: "private-chord",
    frets: [-1, 0, 2, 2, 1, 0],
    capo: 0,
  }];
  const calls: string[] = [];
  async function read<T>(url: string, options?: RequestInit): Promise<T> {
    assert.equal(options?.cache, "no-store");
    calls.push(url);
    assert.ok(["/api/scores", "/api/fingerings"].includes(url));
    return structuredClone(url === "/api/scores" ? library : fingerings) as T;
  }
  const original = async (id: string) => {
    assert.equal(id, "private-file");
    calls.push(id);
    return pdf;
  };
  return { library, score, fingerings, read, original, calls };
}

test("单谱分享只打包可公开字段，原件只读一次，编排仍关联正确的 PDF 页", async () => {
  const { read, original, calls } = fixture();
  const preview = await prepareExport(share, read);
  assert.deepEqual(preview.counts, {
    scores: 1, originals: 1, arrangements: 1, notes: 0, annotations: 0, fingerings: 0,
  });
  const bytes = await buildVerifiedExport(preview, read, original);
  assert.deepEqual(calls, ["/api/scores", "private-file", "/api/scores"]);
  assert.doesNotMatch(new TextDecoder().decode(bytes), /private-/);
  const restored = planBackupRestore(await parseBackup(bytes));
  assert.equal(restored.fingerings.length, 0);
  assert.deepEqual(restored.files[0].bytes, pdf);
  const [score] = restored.scores;
  assert.deepEqual(score.pages.map((p) => p.pdfPage), [2, 1]);
  assert.equal(score.pages[0].fileId, score.pages[1].fileId);
  assert.equal(score.pages[1].rotation, 90);
  const bar = score.arrangement!.sections[0].bars[0];
  assert.equal(bar.pageId, score.pages[1].id);
  assert.equal(bar.lyrics![0].text, "保留的歌词");
  assert.equal(score.favorite, false);
  assert.equal(score.status, "planned");
  assert.equal(score.createdAt + score.lastOpened + score.lastPage, 0);
});

test("个人备份保留原件、私人记录和全库指型，示范谱不重复、不复活", async () => {
  const { read, original, score, fingerings, library } = fixture();
  for (const scope of [personal, { kind: "library" }] as const) {
    const preview = await prepareExport(scope, read);
    const count = scope.kind === "personal" ? 1 : 3;
    assert.deepEqual(preview.counts, {
      scores: count, originals: 1, arrangements: 1, notes: 1, annotations: 1, fingerings: 1,
    });
    library.scores.reverse();
    const bytes = await buildVerifiedExport(preview, read, original);
    const parsed = await parseBackup(bytes);
    const saved = parsed.manifest.scores.find((s) => s.id === score.id)!;
    assert.equal(saved.note, score.note);
    assert.equal(saved.lastPage, 1);
    assert.deepEqual(saved.annotations, score.annotations);
    assert.deepEqual(parsed.manifest.fingerings, fingerings);
    if (scope.kind === "library") {
      assert.deepEqual(parsed.manifest.scores.map((s) => s.title).sort(),
        [score.title, "改名示范谱", DEMOS[2].title].sort());
    }
  }
});

test("打包期间另一个窗口改谱、改收藏、增删曲谱，拒绝下载旧版本", async () => {
  for (const change of ["edit", "chord", "import", "delete"]) {
    const { read, original, score, library, fingerings } = fixture();
    const scope: ExportScope = change === "import" ? { kind: "library" } : personal;
    const preview = await prepareExport(scope, read);
    await assert.rejects(buildVerifiedExport(preview, read, async (id) => {
      if (change === "edit") score.note = "更新后的笔记";
      if (change === "chord") fingerings[0].note = "更新后的指型";
      if (change === "import") library.scores.push({ ...DEMOS[0], id: "new" });
      if (change === "delete") library.scores = [];
      return original(id);
    }), /变化|已从本机曲谱库删除/);
    if (change === "delete") continue;
    const next = await prepareExport(scope, read);
    const { manifest } = await parseBackup(await buildVerifiedExport(next, read, original));
    assert.equal(manifest.scores.find((s) => s.id === score.id)?.note, score.note);
    assert.equal(manifest.fingerings![0].note, fingerings[0].note);
    if (change === "import") assert.ok(manifest.scores.some((s) => s.id === "new"));
  }
});

test("原件损坏时导出自检会拒绝 ZIP", async () => {
  const { read } = fixture();
  const preview = await prepareExport(share, read);
  await assert.rejects(
    buildVerifiedExport(preview, read, async () => new Uint8Array([1, 2])),
    /曲谱原文件损坏/,
  );
});

test("清单使用紧凑 JSON，提前区分数量和清单大小限制", async () => {
  const { read, score, library } = fixture();
  const scope = { kind: "library" } as const;
  const preview = await prepareExport(scope, read);
  const text = new TextDecoder().decode(preview.manifest);
  assert.equal(text, JSON.stringify(JSON.parse(text)));
  library.scores = Array.from({ length: 101 }, (_, i) => ({ ...score, id: String(i) }));
  await assert.rejects(prepareExport(scope, read), /100 份曲谱/);
  const tooMany = Math.ceil(MANIFEST_MAX_BYTES / (500 * 3));
  for (const s of library.scores.slice(0, 12))
    s.annotations = Array.from({ length: Math.ceil(tooMany / 12) }, (_, i) => ({
      ...score.annotations[0], id: String(i), text: "谱".repeat(500),
    }));
  library.scores.length = 12;
  await assert.rejects(prepareExport(scope, read), /清单超过 8 MiB/);
});
