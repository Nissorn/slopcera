import type { ModelRegistry } from '~/ai';

type Limits = Pick<ModelRegistry['limits'], 'explainerDailyCap' | 'explainerPerUserPerMinute'>;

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
  throw new Error('not implemented');
}
