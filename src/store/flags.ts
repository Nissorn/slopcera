import { type FlagKind, type FlagView, type Lesson, type NewFlag, blockText, flagColumns, flagTargetFrom } from '~/domain';
import { all, first } from './lesson-rows';
import { reopenLesson } from './drafts';
import { type SuggestionView, suggestedState } from './personal';
import { stmt } from './statements';

type Block = Lesson['blocks'][number];

const QUOTE_MAX = 500;
const clip = (text: string) => (text.length > QUOTE_MAX ? `${text.slice(0, QUOTE_MAX - 1)}…` : text);

/**
 * File a flag on a published lesson row. The target must exist in it (a sentence in the lesson's
 * slop check report, an equation or block in its blocks, a quiz item by row id). A repeat by the same learner
 * on the same target returns the first flag's id with `duplicate: true`. `over-cap` when the learner already has `limits.openFlagsPerLearner` open flags.
 */
export async function fileFlag(
  db: D1Database,
  reporter: string,
  flag: NewFlag,
  now: number,
  limits: { openFlagsPerLearner: number },
): Promise<{ kind: 'ok'; id: string; duplicate: boolean } | { kind: 'not-found' } | { kind: 'over-cap' }> {
  const cols = flagColumns(flag.lesson, flag.target);
  const [lesson, quiz, claim] = await db.batch([
    db
      .prepare(
        `SELECT l.blocks_json FROM lesson l
           JOIN course_version cv ON cv.course_id = l.course_id AND cv.version = l.version AND cv.published_at IS NOT NULL
          WHERE l.id = ?1`,
      )
      .bind(flag.lesson),
    db.prepare(`SELECT stem FROM quiz_item WHERE id = ?2 AND lesson_id = ?1`).bind(flag.lesson, cols.quizItemId),
    db
      .prepare(
        `SELECT json_extract(c.value, '$.text') AS text
           FROM lesson l
           JOIN course_version v ON v.course_id = l.course_id AND v.version = l.version
           JOIN json_each(v.report_json, '$.lessons') r ON json_extract(r.value, '$.lesson') = l.slug
           JOIN json_each(r.value, '$.claims') c ON json_extract(c.value, '$.claimId') = ?2
          WHERE l.id = ?1`,
      )
      .bind(flag.lesson, cols.claimId),
  ]);
  const row = first<{ blocks_json: string }>(lesson!);
  if (!row) return { kind: 'not-found' };
  const block = cols.blockId === null ? undefined : (JSON.parse(row.blocks_json) as Block[]).find((b) => b.id === cols.blockId);

  const quote = (() => {
    switch (flag.target.kind) {
      case 'sentence':
        return first<{ text: string }>(claim!)?.text;
      case 'equation':
        return block?.kind === 'equation' ? block.latex : undefined;
      case 'block':
        return block && blockText(block);
      case 'quiz':
        return first<{ stem: string }>(quiz!)?.stem;
    }
  })();
  if (quote === undefined) return { kind: 'not-found' };

  const id = crypto.randomUUID();
  const { meta } = await db
    .prepare(
      `INSERT OR IGNORE INTO flag (id, lesson_id, quiz_item_id, block_id, claim_id, kind, note, reporter_user_id, status, created_at, quote)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'open', ?9, ?10
        WHERE (SELECT count(*) FROM flag WHERE reporter_user_id = ?8 AND status = 'open') < ?11`,
    )
    .bind(id, flag.lesson, cols.quizItemId, cols.blockId, cols.claimId, flag.kind, flag.note, reporter, now, clip(quote), limits.openFlagsPerLearner)
    .run();
  if (meta.changes > 0) return { kind: 'ok', id, duplicate: false };

  const dup = await db
    .prepare(
      `SELECT id FROM flag
        -- The COALESCE below must equal the flag_one_open index expression in migrations/0004_study.sql.
        WHERE reporter_user_id = ?1 AND lesson_id = ?2 AND kind = ?3 AND COALESCE(claim_id, quiz_item_id, block_id, '') = ?4 AND status = 'open'
        ORDER BY created_at, rowid LIMIT 1`,
    )
    .bind(reporter, flag.lesson, flag.kind, cols.claimId ?? cols.quizItemId ?? cols.blockId ?? '')
    .first<{ id: string }>();
  return dup ? { kind: 'ok', id: dup.id, duplicate: true } : { kind: 'over-cap' };
}

interface FlagRow {
  id: string;
  lesson_id: string;
  quiz_item_id: string | null;
  block_id: string | null;
  claim_id: string | null;
  kind: FlagKind;
  note: string;
  quote: string | null;
  created_at: number;
  status: 'open' | 'accepted' | 'rejected';
  resolved_at: number | null;
  resolution_note: string | null;
  reopened_lesson_id: string | null;
  slug: string;
  title: string;
  version: number;
}

/** Each of the open and the resolved groups is cut to this many rows, newest first, so resolutions can never push open flags out. */
export const FLAGS_PER_STATUS = 50;

const FLAGS_OF_COURSE = `SELECT * FROM (
                          SELECT f.id, f.lesson_id, f.quiz_item_id, f.block_id, f.claim_id, f.kind, f.note, f.quote, f.created_at, f.status,
                                 f.resolved_at, f.resolution_note, f.reopened_lesson_id, l.slug, l.title, l.version, f.rowid AS seq,
                                 ROW_NUMBER() OVER (PARTITION BY f.status = 'open' ORDER BY COALESCE(f.resolved_at, f.created_at) DESC, f.rowid DESC) AS n
                            FROM flag f JOIN lesson l ON l.id = f.lesson_id
                           WHERE l.course_id = ?1)
                         WHERE n <= ?2
                         ORDER BY status <> 'open', COALESCE(resolved_at, created_at) DESC, seq DESC`;

const flagsOfCourse = (db: D1Database, courseSlug: string) => db.prepare(FLAGS_OF_COURSE).bind(courseSlug, FLAGS_PER_STATUS);

function toFlagView(r: FlagRow): FlagView | null {
  const target = flagTargetFrom(r.lesson_id, { blockId: r.block_id, claimId: r.claim_id, quizItemId: r.quiz_item_id });
  if (!target) return null;
  const base = { id: r.id, lessonSlug: r.slug, lessonTitle: r.title, version: r.version, target, kind: r.kind, note: r.note, quote: r.quote, createdAt: r.created_at };
  switch (r.status) {
    case 'open':
      return { ...base, status: 'open' };
    case 'accepted':
      return { ...base, status: 'accepted', resolvedAt: r.resolved_at ?? r.created_at, resolutionNote: r.resolution_note, reopened: r.reopened_lesson_id !== null };
    case 'rejected':
      return { ...base, status: 'rejected', resolvedAt: r.resolved_at ?? r.created_at, resolutionNote: r.resolution_note };
  }
}

const flagViews = (rows: readonly FlagRow[]) => rows.flatMap((r) => toFlagView(r) ?? []);

/** Public: the flags on any version of a published course, open first, then resolved newest first, each group capped at `FLAGS_PER_STATUS`. Null for an unknown course. */
export async function courseFlags(db: D1Database, courseSlug: string): Promise<FlagView[] | null> {
  const [course, flags] = await db.batch([
    db.prepare(`SELECT 1 FROM course WHERE id = ?1 AND status = 'published'`).bind(courseSlug),
    flagsOfCourse(db, courseSlug),
  ]);
  return first(course!) ? flagViews(all<FlagRow>(flags!)) : null;
}

export interface CreatorInbox {
  flags: FlagView[];
  suggestions: SuggestionView[];
}

/** Owner-scoped; null when the user does not own the course. */
export async function creatorInbox(db: D1Database, owner: string, courseSlug: string): Promise<CreatorInbox | null> {
  const [course, flags, suggestions] = await db.batch([
    db.prepare(`SELECT 1 FROM course WHERE id = ?1 AND owner_user_id = ?2`).bind(courseSlug, owner),
    flagsOfCourse(db, courseSlug),
    db
      .prepare(
        `SELECT p.id, p.kind, p.anchor_block_id, p.md, p.quote, p.suggested_at, p.suggestion_resolution, u.display_name, l.slug, l.title, l.version
           FROM personal_item p JOIN lesson l ON l.id = p.lesson_id JOIN user u ON u.id = p.user_id
          WHERE l.course_id = ?1 AND p.suggested_to_creator = 1
          ORDER BY p.suggestion_resolution IS NOT NULL, p.suggested_at DESC, p.rowid DESC`,
      )
      .bind(courseSlug),
  ]);
  if (!first(course!)) return null;
  return {
    flags: flagViews(all<FlagRow>(flags!)),
    suggestions: all<{
      id: string;
      kind: SuggestionView['kind'];
      anchor_block_id: string;
      md: string;
      quote: string | null;
      suggested_at: number;
      suggestion_resolution: 'used' | 'dismissed' | null;
      display_name: string;
      slug: string;
      title: string;
      version: number;
    }>(suggestions!).map((s) => ({
      id: s.id,
      lessonSlug: s.slug,
      lessonTitle: s.title,
      version: s.version,
      block: s.anchor_block_id as SuggestionView['block'],
      kind: s.kind,
      md: s.md,
      quote: s.quote,
      suggestedAt: s.suggested_at,
      author: s.display_name,
      state: suggestedState(s.suggestion_resolution),
    })),
  };
}

export type FlagDecision = { decision: 'reject' | 'accept'; note: string | null };

export type ResolveFlagResult =
  /** `reopened` is null when the lesson is gone from the course: the flag is accepted and nothing reopens. */
  | { kind: 'accepted'; reopened: { lessonSlug: string; draftVersion: number } | null }
  | { kind: 'rejected' }
  | { kind: 'already-resolved' }
  | { kind: 'not-found' };

const stillOpen = (flagId: string) => (free: number) => stmt(`EXISTS (SELECT 1 FROM flag WHERE id = ?${free} AND status = 'open')`, flagId);

export async function resolveFlag(
  db: D1Database,
  owner: string,
  courseSlug: string,
  flagId: string,
  decision: FlagDecision,
  now: number,
): Promise<ResolveFlagResult> {
  const flag = await db
    .prepare(
      `SELECT f.status, l.slug FROM flag f JOIN lesson l ON l.id = f.lesson_id JOIN course c ON c.id = l.course_id
        WHERE f.id = ?1 AND c.id = ?2 AND c.owner_user_id = ?3`,
    )
    .bind(flagId, courseSlug, owner)
    .first<{ status: string; slug: string }>();
  if (!flag) return { kind: 'not-found' };
  if (flag.status !== 'open') return { kind: 'already-resolved' };
  const note = decision.note?.trim() || null;

  if (decision.decision === 'reject') {
    const { meta } = await db
      .prepare(`UPDATE flag SET status = 'rejected', resolved_at = ?2, resolution_note = ?3 WHERE id = ?1 AND status = 'open'`)
      .bind(flagId, now, note)
      .run();
    return meta.changes > 0 ? { kind: 'rejected' } : { kind: 'already-resolved' };
  }

  const accept = (reopened: string | null) =>
    stmt(
      `UPDATE flag SET status = 'accepted', resolved_at = ?2, resolution_note = ?3, reopened_lesson_id = ?4 WHERE id = ?1 AND status = 'open'`,
      flagId, now, note, reopened,
    );
  const reopened = await reopenLesson(db, owner, courseSlug, flag.slug, (draftLessonId) => ({
    guard: stillOpen(flagId),
    statements: [accept(draftLessonId)],
  }));
  switch (reopened.kind) {
    case 'not-found':
      return { kind: 'not-found' };
    case 'reopened':
      return { kind: 'accepted', reopened: { lessonSlug: flag.slug, draftVersion: reopened.draftVersion } };
    case 'lesson-missing': {
      const s = accept(null);
      const { meta } = await db.prepare(s.sql).bind(...s.params).run();
      return meta.changes > 0 ? { kind: 'accepted', reopened: null } : { kind: 'already-resolved' };
    }
  }
}
