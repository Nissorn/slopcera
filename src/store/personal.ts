import type { BlockId, LessonRef, NewPersonalItem, PersonalItem } from '~/domain';

/**
 * Insert for a published lesson row whose blocks contain `block` (the json_each guard `recordProgress`
 * uses). Needs no enrollment. Never touches `lesson` or `blocks_json`.
 */
export async function addPersonalItem(
  db: D1Database,
  userId: string,
  item: NewPersonalItem,
  now: number,
): Promise<{ kind: 'ok'; item: PersonalItem } | { kind: 'not-found' }> {
  throw new Error('not implemented');
}

/**
 * The learner's items for this lesson across every version of it (same course, same slug), oldest
 * first. `orphan` is true when the anchor block is not in the version `lesson` names. One query.
 */
export async function personalItems(db: D1Database, userId: string, lesson: LessonRef): Promise<PersonalItem[]> {
  throw new Error('not implemented');
}

/** Owner-scoped delete. Deleting a missing item is `ok`. */
export async function deletePersonalItem(db: D1Database, userId: string, id: string): Promise<'ok'> {
  throw new Error('not implemented');
}

/**
 * suggest=true sets suggested_to_creator=1 and suggested_at=now, unless the creator already decided.
 * suggest=false withdraws an open suggestion. Repeating either is a no-op.
 */
export async function setSuggested(
  db: D1Database,
  userId: string,
  id: string,
  suggest: boolean,
  now: number,
): Promise<'ok' | 'not-found' | 'resolved'> {
  throw new Error('not implemented');
}

export interface SuggestionView {
  id: string;
  lessonSlug: string;
  lessonTitle: string;
  version: number;
  block: BlockId;
  kind: PersonalItem['kind'];
  md: string;
  quote: string | null;
  suggestedAt: number;
  /** The creator sees who suggested. */
  author: string;
  state: 'open' | 'used' | 'dismissed';
}

/** The creator's decision on a suggestion. Owner-scoped through course.owner_user_id. Never edits the course. */
export async function resolveSuggestion(
  db: D1Database,
  owner: string,
  courseSlug: string,
  id: string,
  decision: 'used' | 'dismissed',
): Promise<'ok' | 'not-found'> {
  throw new Error('not implemented');
}
