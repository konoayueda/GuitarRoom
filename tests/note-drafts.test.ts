import assert from "node:assert/strict";
import { test } from "node:test";
import { DEMOS } from "../lib/models";
import { createNoteDraft, readNoteDrafts, forgetNote } from "../lib/note-drafts";

import { storageFixture } from "./storage-fixture";

test("笔记保留空串草稿，按曲谱及创建时间隔离", () => {
  const storage = storageFixture();
  const score = { ...DEMOS[0], createdAt: 42, note: "原笔记" };
  const draft = createNoteDraft(score, "");
  storage.setItem(draft.key, JSON.stringify(draft));
  storage.setItem("xianjian:note:v1:broken", "{");
  assert.deepEqual(readNoteDrafts(storage, [score]), [draft]);
  assert.deepEqual(readNoteDrafts(storage, [DEMOS[1], { ...score, createdAt: 43 }]), []);
});

test("迟到的确认不能删除新的输入或其他窗口的草稿", () => {
  const storage = storageFixture();
  const score = DEMOS[0];
  const old = createNoteDraft(score, "第一版");
  const newer = createNoteDraft(score, "第二版", old);
  const other = createNoteDraft(score, "另一个窗口");
  for (const entry of [old, newer, other])
    storage.setItem(entry.key, JSON.stringify(entry));
  forgetNote(storage, old);
  assert.equal(readNoteDrafts(storage, [score]).length, 2);
  forgetNote(storage, newer);
  assert.deepEqual(readNoteDrafts(storage, [score]), [other]);
});
