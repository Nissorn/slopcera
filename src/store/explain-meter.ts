import type { ModelRegistry } from '~/ai';

type Limits = Pick<ModelRegistry['limits'], 'explainerDailyCap' | 'explainerPerUserPerMinute'>;

const MINUTE = 60_000;
const DAY = 86_400_000;
const KEEP = 2 * DAY;

/**
 * Reserve one explain_call row for a signed-in user, or say which cap refused. One D1 batch prunes
 * rows older than 2 days, then runs a conditional INSERT ... SELECT that checks both caps in the same
 * statement, so a burst cannot overshoot. On no change, one read says which limit refused and, for the
 * minute window, when the oldest counted row ages out.
 */
export async function reserveExplainCall(
  db: D1Database,
  userId: string,
  now: number,
  limits: Limits,
): Promise<'open' | { reason: 'minute'; retryAfterSec: number } | { reason: 'day' }> {
  const day = Math.floor(now / DAY);
  const [, insert] = await db.batch([
    db.prepare(`DELETE FROM explain_call WHERE at < ?1`).bind(now - KEEP),
    db
      .prepare(
        `INSERT INTO explain_call (user_id, at, day)
         SELECT ?1, ?2, ?3
          WHERE (SELECT count(*) FROM explain_call WHERE user_id = ?1 AND at > ?2 - ${MINUTE}) < ?4
            AND (SELECT count(*) FROM explain_call WHERE day = ?3) < ?5`,
      )
      .bind(userId, now, day, limits.explainerPerUserPerMinute, limits.explainerDailyCap),
  ]);
  if (insert!.meta.changes > 0) return 'open';

  const seen = await db
    .prepare(
      `SELECT (SELECT count(*) FROM explain_call WHERE day = ?1) AS today,
              (SELECT min(at) FROM explain_call WHERE user_id = ?2 AND at > ?3 - ${MINUTE}) AS oldest`,
    )
    .bind(day, userId, now)
    .first<{ today: number; oldest: number | null }>();
  // The day is checked first: waiting a minute does not help when the day is used up.
  if ((seen?.today ?? 0) >= limits.explainerDailyCap) return { reason: 'day' };
  const frees = (seen?.oldest ?? now) + MINUTE;
  return { reason: 'minute', retryAfterSec: Math.max(1, Math.ceil((frees - now) / 1000)) };
}
