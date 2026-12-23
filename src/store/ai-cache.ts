import type { ModelStep } from '~/domain';

/** D1 is the durable AI cache (research 02: KV Free allows 1,000 writes/day; Cache API may not work on workers.dev). */
export interface CachedResponse {
  responseJson: string;
  model: string;
}

/** Hit: returns the row and bumps `hits` in the same round trip. */
export async function cacheGet(db: D1Database, key: string): Promise<CachedResponse | null> {
  const row = await db
    .prepare('UPDATE ai_cache SET hits = hits + 1 WHERE key = ?1 RETURNING response_json, model')
    .bind(key)
    .first<{ response_json: string; model: string }>();
  return row ? { responseJson: row.response_json, model: row.model } : null;
}

/** Idempotent: first writer wins, so two concurrent misses both succeed. */
export async function cachePut(
  db: D1Database,
  entry: { key: string; kind: ModelStep; lessonId: string | null; responseJson: string; model: string },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ai_cache (key, kind, lesson_id, response_json, model, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(key) DO NOTHING`,
    )
    .bind(entry.key, entry.kind, entry.lessonId, entry.responseJson, entry.model, Date.now())
    .run();
}
