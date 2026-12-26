import { z } from "zod";

export const progressSchema = z
  .object({
    lastOpened: z.number().int().safe().min(0),
    lastPage: z.number().int().min(0).max(199).optional(),
  })
  .strict();

// Both writers merge progress from the live row, not a stale SELECT snapshot.
// ?1 is the opening time, ?2 the optional zero-based page. Opening a score
// without turning a page must keep the position another window just saved.
const progressFields = `
  '$.lastOpened', max(?1, coalesce(json_extract(body, '$.lastOpened'), 0)),
  '$.lastPage', CASE
    WHEN ?2 IS NOT NULL AND ?1 >= coalesce(json_extract(body, '$.lastOpened'), 0)
      THEN ?2
    ELSE coalesce(json_extract(body, '$.lastPage'), 0)
  END`;

// Retain the original JSON format so reads, backups and existing local databases
// need no migration. A missing updatedAt identifies a tombstone.
export const updateProgress = `
  UPDATE scores
  SET body = CASE WHEN ?2 >= json_array_length(body, '$.pages')
    THEN body ELSE json_set(body, ${progressFields}) END
  WHERE owner = ?3 AND id = ?4 AND json_extract(body, '$.updatedAt') IS NOT NULL
  RETURNING json_extract(body, '$.lastOpened') AS lastOpened,
            json_extract(body, '$.lastPage') AS lastPage,
            json_array_length(body, '$.pages') AS pageCount`;

// Compare the content version, not the whole JSON including reading progress.
// The same condition excludes rows deleted since the caller's initial read.
export const updateScoreContent = `
  UPDATE scores
  SET body = json_set(?3, ${progressFields}), updated_at = ?4
  WHERE owner = ?5 AND id = ?6 AND json_extract(body, '$.updatedAt') = ?7
  RETURNING body`;

export const markScoreDeleted = `
  UPDATE scores SET body = ?, updated_at = ?
  WHERE owner = ? AND id = ? AND json_extract(body, '$.updatedAt') = ?`;
