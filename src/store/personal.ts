import type { BlockId, ChunkId, LessonRef, NewPersonalItem, PersonalItem, SuggestionState } from '~/domain';

const hasBlock = (param: number) => `EXISTS (SELECT 1 FROM json_each(l.blocks_json) WHERE json_extract(value, '$.id') = ?${param})`;
const PUBLISHED = `JOIN course_version cv ON cv.course_id = l.course_id AND cv.version = l.version AND cv.published_at IS NOT NULL`;

/** `suggested_to_creator` and `suggestion_resolution` are the only stored facts; the state is read off them. */
export const suggestionState = (suggested: number, resolution: string | null): SuggestionState =>
  suggested === 0 ? 'none' : resolution === 'used' || resolution === 'dismissed' ? resolution : 'open';

interface ItemRow {
  id: string;
  kind: PersonalItem['kind'];
  source: PersonalItem['source'];
  anchor_block_id: string;
  md: string;
  quote: string | null;
  cites_json: string;
  suggested_to_creator: number;
  suggestion_resolution: string | null;
  created_at: number;
  version: number;
  orphan: number;
}

const toItem = (r: ItemRow): PersonalItem => ({
  id: r.id,
  kind: r.kind,
  source: r.source,
  block: r.anchor_block_id as BlockId,
  orphan: r.orphan === 1,
  md: r.md,
  quote: r.quote,
  cites: JSON.parse(r.cites_json) as ChunkId[],
  suggestion: suggestionState(r.suggested_to_creator, r.suggestion_resolution),
  version: r.version,
  createdAt: r.created_at,
});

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
  const id = crypto.randomUUID();
  const saved = item.kind === 'saved_explanation';
  const { meta } = await db
    .prepare(
      `INSERT INTO personal_item (id, user_id, lesson_id, anchor_block_id, kind, md, source, created_at, quote, cites_json)
       SELECT ?1, ?2, l.id, ?4, ?5, ?6, 'web', ?7, ?8, ?9 FROM lesson l ${PUBLISHED}
        WHERE l.id = ?3 AND ${hasBlock(4)}`,
    )
    .bind(id, userId, item.lesson, item.block, item.kind, item.md, now, saved ? item.quote : null, JSON.stringify(saved ? item.cites : []))
    .run();
  if (meta.changes === 0) return { kind: 'not-found' };
  return {
    kind: 'ok',
    item: {
      id,
      kind: item.kind,
      source: 'web',
      block: item.block,
      orphan: false,
      md: item.md,
      quote: saved ? item.quote : null,
      cites: saved ? item.cites : [],
      suggestion: 'none',
      version: Number(item.lesson.split('/')[1]!.slice(1)),
      createdAt: now,
    },
  };
}

/**
 * The learner's items for this lesson across every version of it (same course, same slug), oldest
 * first. `orphan` is true when the anchor block is not in the version `lesson` names. One query.
 */
export async function personalItems(db: D1Database, userId: string, lesson: LessonRef): Promise<PersonalItem[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.kind, p.source, p.anchor_block_id, p.md, p.quote, p.cites_json, p.suggested_to_creator,
              p.suggestion_resolution, p.created_at, l.version,
              NOT EXISTS (SELECT 1 FROM json_each(cur.blocks_json) WHERE json_extract(value, '$.id') = p.anchor_block_id) AS orphan
         FROM lesson cur
         JOIN lesson l ON l.course_id = cur.course_id AND l.slug = cur.slug
         JOIN personal_item p ON p.lesson_id = l.id AND p.user_id = ?2
        WHERE cur.id = ?1
        ORDER BY p.created_at, p.rowid`,
    )
    .bind(lesson, userId)
    .all<ItemRow>();
  return results.map(toItem);
}

/** Owner-scoped delete. Deleting a missing item is `ok`. */
export async function deletePersonalItem(db: D1Database, userId: string, id: string): Promise<'ok'> {
  await db.prepare(`DELETE FROM personal_item WHERE id = ?1 AND user_id = ?2`).bind(id, userId).run();
  return 'ok';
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
  const { meta } = await db
    .prepare(
      `UPDATE personal_item
          SET suggested_to_creator = ?3,
              suggested_at = CASE WHEN ?3 = 0 THEN NULL WHEN suggested_to_creator = 1 THEN suggested_at ELSE ?4 END
        WHERE id = ?1 AND user_id = ?2 AND suggestion_resolution IS NULL`,
    )
    .bind(id, userId, suggest ? 1 : 0, now)
    .run();
  if (meta.changes > 0) return 'ok';
  const row = await db.prepare(`SELECT 1 FROM personal_item WHERE id = ?1 AND user_id = ?2`).bind(id, userId).first();
  return row ? 'resolved' : 'not-found';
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
  const { meta } = await db
    .prepare(
      `UPDATE personal_item SET suggestion_resolution = ?4
        WHERE id = ?1 AND suggested_to_creator = 1
          AND lesson_id IN (SELECT l.id FROM lesson l JOIN course c ON c.id = l.course_id WHERE c.id = ?2 AND c.owner_user_id = ?3)`,
    )
    .bind(id, courseSlug, owner, decision)
    .run();
  return meta.changes > 0 ? 'ok' : 'not-found';
}
