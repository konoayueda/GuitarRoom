import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import { EMPTY_ARRANGEMENT } from "../lib/arrangement";
import { BACKUP_MANIFEST, parseBackup, planBackupRestore } from "../lib/backup";
import { buildVerifiedExport, prepareExport, type ExportScope } from "../lib/backup-export";
import { DEMOS, practiceSegmentsSchema, type Score } from "../lib/models";
import { segmentProblem, type PracticeSegment } from "../lib/practice-segments";

const readSegment = {
  mode: "read", id: "segment-read", name: "练习副歌换指",
  from: "bar-1", to: "bar-2", example: false, loop: true,
  rate: 0.75, part: "guitar", countIn: 2,
} satisfies PracticeSegment;
const scoreSegment = {
  mode: "score", id: "segment-score", name: "跨页的难点",
  a: { pageId: "page-1", fraction: 0.6, rotation: 0 },
  b: { pageId: "page-2", fraction: 0.25, rotation: 90 },
  speed: 18, zoom: "100", delay: "3", loop: false,
} satisfies PracticeSegment;

function fixture(): Score {
  return {
    ...DEMOS[0],
    id: "test",
    demoId: undefined,
    pages: [1, 2].map((pdfPage) => ({
      id: "page-" + pdfPage, fileId: "pdf", name: "test.pdf",
      type: "application/pdf", pdfPage, rotation: pdfPage === 1 ? 0 : 90,
    })),
    arrangement: {
      ...EMPTY_ARRANGEMENT,
      sections: [{
        id: "section", repeat: 1, label: "主歌",
        bars: [1, 2].map((i) => ({
          id: "bar-" + i,
          pageId: "page-" + i,
          events: [{ id: "e-" + i, chord: null, durationTicks: 96 }],
        })),
      }],
    },
    practiceSegments: structuredClone([readSegment, scoreSegment]),
  };
}

async function archive(score: Score, kind: ExportScope["kind"]) {
  const scope: ExportScope = kind === "library" ? { kind } : { kind, id: score.id };
  const read = async <T>(url: string) => (
    url === "/api/scores"
      ? { scores: [score], dismissedDemoIds: DEMOS.map((s) => s.id) }
      : []
  ) as T;
  const preview = await prepareExport(scope, read);
  const bytes = await buildVerifiedExport(
    preview, read, async () => new TextEncoder().encode("%PDF-1.7\n"),
  );
  return { bytes, parsed: await parseBackup(bytes), count: preview.counts.segments ?? 0 };
}

test("命名练习段按曲谱限制数量及标识，允许删除至空列表", () => {
  const items = Array.from({ length: 100 }, (_, i) => ({ ...readSegment, id: String(i) }));
  assert.ok(practiceSegmentsSchema.safeParse(items).success);
  assert.ok(practiceSegmentsSchema.safeParse([]).success);
  for (const invalid of [
    [...items, readSegment],
    [readSegment, { ...scoreSegment, id: readSegment.id }],
    [{ ...readSegment, name: " " }],
    [{ ...readSegment, countIn: 9 }],
    [{ ...scoreSegment, a: { ...scoreSegment.a, fraction: 1.1 } }],
  ]) assert.equal(practiceSegmentsSchema.safeParse(invalid).success, false);
});

test("单谱及全库个人备份保留练习参数，恢复时两端原谱页和编排关联页同步换号", async () => {
  for (const kind of ["personal", "library"] as const) {
    const score = fixture();
    const { parsed, count } = await archive(score, kind);
    assert.equal(count, 2);
    assert.equal(parsed.manifest.version, 3);
    const [copy] = planBackupRestore(parsed).scores;
    const [read, original] = copy.practiceSegments!;
    assert.equal(segmentProblem(copy, read), undefined);
    assert.equal(segmentProblem(copy, original), undefined);
    assert.deepEqual(read, readSegment);
    const bars = copy.arrangement!.sections[0].bars;
    assert.deepEqual(bars.map((b) => b.id), [readSegment.from, readSegment.to]);
    assert.deepEqual(bars.map((b) => b.pageId), copy.pages.map((p) => p.id));
    assert.notEqual(copy.pages[0].id, scoreSegment.a.pageId);
    assert.notEqual(copy.pages[1].id, scoreSegment.b.pageId);
    assert.deepEqual(original, {
      ...scoreSegment,
      a: { ...scoreSegment.a, pageId: copy.pages[0].id },
      b: { ...scoreSegment.b, pageId: copy.pages[1].id },
    });
    assert.deepEqual(parsed.manifest.scores[0].practiceSegments, score.practiceSegments);
  }
});

test("保留已失效的练习段，删小节、重排和旋转不阻塞个人备份", async () => {
  const score = fixture();
  score.arrangement!.sections[0].bars.pop();
  score.pages.reverse();
  score.pages[0].rotation = 270;
  const { parsed } = await archive(score, "personal");
  const [copy] = planBackupRestore(parsed).scores;
  const [read, original] = copy.practiceSegments!;
  assert.deepEqual(read, readSegment);
  assert.ok(original.mode === "score");
  assert.equal(original.a.pageId, copy.pages[1].id);
  assert.equal(original.b.pageId, copy.pages[0].id);
  assert.equal(original.b.rotation, 90);
  assert.equal(copy.pages[0].rotation, 270);
  assert.ok(segmentProblem(copy, read));
  assert.ok(segmentProblem(copy, original));
});

test("示范谱恢复为普通副本，示范小节仍可定位", async () => {
  const score: Score = {
    ...DEMOS[0],
    practiceSegments: [{
      ...readSegment, example: true, from: "example-0-1", to: "example-0-2",
    }],
  };
  const { parsed } = await archive(score, "personal");
  const [copy] = planBackupRestore(parsed).scores;
  assert.equal(copy.demoId, undefined);
  assert.equal(copy.pages[0].demo, 0);
  assert.equal(segmentProblem(copy, copy.practiceSegments![0]), undefined);
});

test("分享包不写入任何命名段或段名，旧谱和已清空的列表仍可导出 v2", async () => {
  const score = fixture();
  const share = await archive(score, "share");
  assert.equal(share.count, 0);
  assert.equal(share.parsed.manifest.version, 2);
  assert.doesNotMatch(
    new TextDecoder().decode(share.bytes),
    /practiceSegments|练习副歌换指|跨页的难点|segment-score|segment-read/,
  );
  for (const list of [undefined, []]) {
    score.practiceSegments = list;
    const { parsed } = await archive(score, "personal");
    assert.equal(parsed.manifest.version, 2);
    assert.equal("practiceSegments" in planBackupRestore(parsed).scores[0], false);
  }
});

test("仍可读取 v1 备份，损坏的练习段清单不能恢复", async () => {
  const zip = new JSZip();
  const score = { ...DEMOS[0], backupFiles: {} };
  const manifest = {
    format: "xianjian-backup", version: 1, exportedAt: new Date().toISOString(),
    scores: [score],
  };
  zip.file(BACKUP_MANIFEST, JSON.stringify(manifest));
  const legacy = await parseBackup(await zip.generateAsync({ type: "uint8array" }));
  assert.equal(legacy.manifest.version, 1);
  zip.file(BACKUP_MANIFEST, JSON.stringify({
    ...manifest, version: 3,
    scores: [{ ...score, practiceSegments: [readSegment, readSegment] }],
  }));
  await assert.rejects(parseBackup(await zip.generateAsync({ type: "uint8array" })), /备份清单/);
});
