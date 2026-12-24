import type { FlagView, NewFlag } from '~/domain';
import type { SuggestionView } from './personal';

/**
 * File a flag on a published lesson row. The target must exist in it (block through json_each, quiz
 * item by row id, a sentence's block). Reads the flagged text into `quote`. A repeat by the same
 * learner on the same target returns the first flag's id with `duplicate: true`. `over-cap` when the
 * learner already has `limits.openFlagsPerLearner` open flags.
 */
export async function fileFlag(
  db: D1Database,
  reporter: string,
  flag: NewFlag,
  now: number,
  limits: { openFlagsPerLearner: number },
): Promise<{ kind: 'ok'; id: string; duplicate: boolean } | { kind: 'not-found' } | { kind: 'over-cap' }> {
  throw new Error('not implemented');
}

/** Public: every flag on any version of a published course, open first, then resolved newest first. Null for an unknown course. */
export async function courseFlags(db: D1Database, courseSlug: string): Promise<FlagView[] | null> {
  throw new Error('not implemented');
}

export interface CreatorInbox {
  flags: FlagView[];
  suggestions: SuggestionView[];
}

/** Owner-scoped; null when the user does not own the course. */
export async function creatorInbox(db: D1Database, owner: string, courseSlug: string): Promise<CreatorInbox | null> {
  throw new Error('not implemented');
}

export type FlagDecision = { decision: 'reject' | 'accept'; note: string | null };

export type ResolveFlagResult =
  /** `reopened` is null when the lesson is gone from the course: the flag is accepted and nothing reopens. */
  | { kind: 'accepted'; reopened: { lessonSlug: string; draftVersion: number } | null }
  | { kind: 'rejected' }
  | { kind: 'already-resolved' }
  | { kind: 'not-found' };

/**
 * Reject: one conditional UPDATE guarded by status = 'open'. Accept: `reopenLesson` with the flag
 * UPDATE in the same batch. A second accept sees status != 'open' and returns `already-resolved`.
 */
export async function resolveFlag(
  db: D1Database,
  owner: string,
  courseSlug: string,
  flagId: string,
  decision: FlagDecision,
  now: number,
): Promise<ResolveFlagResult> {
  throw new Error('not implemented');
}
