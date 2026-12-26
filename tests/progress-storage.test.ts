import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import {
  markScoreDeleted,
  progressSchema,
  updateProgress,
  updateScoreContent,
} from "../lib/progress-storage";

const score = {
  id: "score",
  updatedAt: 100,
  lastOpened: 0,
  lastPage: 0,
  pages: [{ id: "first" }, { id: "second" }],
  note: "换指",
  favorite: true,
  arrangement: { version: 2, sections: [] },
};

function setup(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync("drizzle/0000_left_gwen_stacy.sql", "utf8"));
  db.prepare("INSERT INTO scores (owner,id,body,updated_at) VALUES (?,?,?,?)")
    .run("me", score.id, JSON.stringify(score), score.updatedAt);
  const read = () => {
    const row = db.prepare("SELECT * FROM scores").get()!;
    return { body: JSON.parse(String(row.body)), version: row.updated_at };
  };
  const progress = (time: number, page: number | null = null) =>
    db.prepare(updateProgress).get(time, page, "me", score.id);
  const save = (snapshot: typeof score, note: string) => {
    const next = { ...snapshot, note, updatedAt: snapshot.updatedAt + 1 };
    return db.prepare(updateScoreContent).get(
      snapshot.lastOpened,
      null,
      JSON.stringify(next),
      next.updatedAt,
      "me",
      score.id,
      snapshot.updatedAt,
    );
  };
  const remove = (version: number) =>
    db.prepare(markScoreDeleted).run(
      JSON.stringify({ id: score.id, deletedAt: 200 }),
      200,
      "me",
      score.id,
      version,
    ).changes;
  return { db, read, progress, save, remove };
}

test("page turns do not invalidate a pending edit, or disappear when it saves", (t) => {
  const { read, progress, save, remove } = setup(t);
  const snapshot = read().body;
  progress(120, 1);
  assert.equal(read().version, snapshot.updatedAt);
  const result = save(snapshot, "副歌换指");
  assert.ok(result);
  const expected = {
    ...score,
    updatedAt: 101,
    note: "副歌换指",
    lastOpened: 120,
    lastPage: 1,
  };
  assert.deepEqual(JSON.parse(String(result.body)), expected);
  assert.equal(save(snapshot, "旧稿"), undefined);
  assert.equal(remove(snapshot.updatedAt), 0);
  assert.deepEqual(read(), { body: expected, version: 101 });
  progress(130, 0);
  assert.deepEqual(read().body, { ...expected, lastOpened: 130, lastPage: 0 });
});

test("reopening and delayed or invalid page turns preserve the latest page", (t) => {
  const { read, progress, db } = setup(t);
  const now = Date.now();
  progress(now, 1);
  assert.equal(progress(now + 1)?.lastPage, 1);
  assert.equal(progress(now - 1, 0)?.lastOpened, now + 1);
  assert.equal(progress(now + 2, 2)?.pageCount, 2);
  assert.equal(db.prepare(updateProgress).get(now + 3, 0, "other", score.id), undefined);
  assert.deepEqual(read(), {
    body: { ...score, lastOpened: now + 1, lastPage: 1 },
    version: score.updatedAt,
  });
});

test("a deletion survives late progress and content requests", (t) => {
  const { read, progress, save, remove } = setup(t);
  progress(120, 1);
  assert.equal(remove(score.updatedAt), 1);
  assert.equal(progress(140, 0), undefined);
  assert.equal(save(score, "旧稿"), undefined);
  assert.deepEqual(read().body, { id: score.id, deletedAt: 200 });
});

test("progress accepts only an opening time and optional zero-based page", () => {
  assert.ok(progressSchema.safeParse({ lastOpened: 0 }).success);
  assert.ok(progressSchema.safeParse({ lastOpened: Date.now(), lastPage: 199 }).success);
  for (const data of [
    {},
    { lastOpened: -1 },
    { lastOpened: Infinity },
    { lastOpened: 1, lastPage: 200 },
    { lastOpened: 1, lastPage: 0.5 },
    { lastOpened: 1, note: "越界写入" },
    { lastOpened: 1, updatedAt: 2 },
  ])
    assert.equal(progressSchema.safeParse(data).success, false);
});
