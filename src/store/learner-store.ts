import {
  type ActivitySource,
  Background,
  BlockId,
  CourseId,
  type CourseProgress,
  CourseSlug,
  type GoogleIdentity,
  LessonSlug,
  type Millis,
  OptionId,
  Pace,
  type ProgressRow,
  type ProgressWrite,
  type User,
  UserId,
  courseProgress,
  millis,
} from '~/domain';

export interface UserRow {
  id: string;
  display_name: string;
  email: string;
  background: string | null;
}

export function toUser(r: UserRow): User {
  return {
    id: UserId.parse(r.id),
    displayName: r.display_name,
    email: r.email,
    background: r.background === null ? null : Background.parse(r.background),
  };
}

export async function upsertGoogleUser(db: D1Database, who: GoogleIdentity, now: Millis): Promise<User> {
  const row = await db
    .prepare(
      `INSERT INTO user (id, display_name, google_sub, email, background, created_at) VALUES (?1, ?2, ?3, ?4, NULL, ?5)
       ON CONFLICT(google_sub) DO UPDATE SET display_name = excluded.display_name, email = excluded.email
       RETURNING id, display_name, email, background`,
    )
    .bind(crypto.randomUUID(), who.name, who.sub, who.email, now)
    .first<UserRow>();
  if (!row) throw new Error('user upsert returned no row');
  return toUser(row);
}

export async function createSession(db: D1Database, idHash: string, user: UserId, now: Millis, expiresAt: Millis): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM session WHERE user_id = ?1 AND expires_at <= ?2`).bind(user, now),
    db.prepare(`INSERT INTO session (id_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)`).bind(idHash, user, now, expiresAt),
  ]);
}

export async function sessionUser(db: D1Database, idHash: string, now: Millis): Promise<User | null> {
  const row = await db
    .prepare(
      `SELECT u.id, u.display_name, u.email, u.background
         FROM session s JOIN user u ON u.id = s.user_id
        WHERE s.id_hash = ?1 AND s.expires_at > ?2`,
    )
    .bind(idHash, now)
    .first<UserRow>();
  return row ? toUser(row) : null;
}

export async function deleteSession(db: D1Database, idHash: string): Promise<void> {
  await db.prepare(`DELETE FROM session WHERE id_hash = ?1`).bind(idHash).run();
}

export async function setBackground(db: D1Database, user: UserId, background: Background): Promise<void> {
  await db.prepare(`UPDATE user SET background = ?2 WHERE id = ?1`).bind(user, background).run();
}

const SAME_PACE = ['kind', 'lessons', 'date'].map((k) => `json_extract(enrollment.pace_json, '$.${k}') IS json_extract(excluded.pace_json, '$.${k}')`).join(' AND ');

export async function enroll(db: D1Database, user: UserId, course: CourseSlug, pace: Pace, now: Millis): Promise<'enrolled' | 'no_such_course'> {
  const { meta } = await db
    .prepare(
      `INSERT INTO enrollment (user_id, course_id, pace_json, started_at)
       SELECT ?1, c.id, ?3, ?4 FROM course c WHERE c.slug = ?2 AND c.status = 'published'
       ON CONFLICT(user_id, course_id) DO UPDATE SET pace_json = excluded.pace_json WHERE NOT (${SAME_PACE})`,
    )
    .bind(user, course, JSON.stringify(pace), now)
    .run();
  if (meta.changes > 0) return 'enrolled';
  const published = await db.prepare(`SELECT 1 FROM course WHERE slug = ?1 AND status = 'published'`).bind(course).first();
  return published ? 'enrolled' : 'no_such_course';
}

/** Never changes an existing pace, unlike `enroll`. A new enrollment gets the enroll form's default: 3 lessons a week. */
export async function ensureEnrolled(db: D1Database, user: UserId, course: CourseSlug, now: Millis): Promise<'already' | 'now' | 'no_such_course'> {
  const pace: Pace = { kind: 'per-week', lessons: 3, setAt: now };
  const { meta } = await db
    .prepare(
      `INSERT INTO enrollment (user_id, course_id, pace_json, started_at)
       SELECT ?1, c.id, ?3, ?4 FROM course c WHERE c.slug = ?2 AND c.status = 'published'
       ON CONFLICT(user_id, course_id) DO NOTHING`,
    )
    .bind(user, course, JSON.stringify(pace), now)
    .run();
  if (meta.changes > 0) return 'now';
  const published = await db.prepare(`SELECT 1 FROM course WHERE slug = ?1 AND status = 'published'`).bind(course).first();
  return published ? 'already' : 'no_such_course';
}

export interface AttemptFeedback {
  correct: boolean;
  chosen: OptionId;
  answer: OptionId;
  explanation: string;
  likelyMisconception: string | null;
}

/** Reads the stored attempt, so a replayed attempt id returns the first answer's feedback. No model call. */
export async function attemptFeedback(db: D1Database, user: UserId, attemptId: string): Promise<AttemptFeedback | null> {
  const row = await db
    .prepare(
      `SELECT a.chosen, a.correct, q.correct AS answer, q.explanation, q.options_json
         FROM quiz_attempt a JOIN quiz_item q ON q.id = a.quiz_item_id
        WHERE a.id = ?1 || ':' || ?2`,
    )
    .bind(user, attemptId)
    .first<{ chosen: string; correct: number; answer: string; explanation: string; options_json: string }>();
  if (!row) return null;
  const chosen = OptionId.parse(row.chosen);
  const options = JSON.parse(row.options_json) as { id: string; misconception: { note: string } | null }[];
  return {
    correct: row.correct === 1,
    chosen,
    answer: OptionId.parse(row.answer),
    explanation: row.explanation,
    likelyMisconception: row.correct === 1 ? null : (options.find((o) => o.id === chosen)?.misconception?.note ?? null),
  };
}

const hasBlock = (param: number) => `EXISTS (SELECT 1 FROM json_each(l.blocks_json) WHERE json_extract(value, '$.id') = ?${param})`;
const PUBLISHED = `JOIN course_version cv ON cv.course_id = l.course_id AND cv.version = l.version AND cv.published_at IS NOT NULL`;
const ENROLLED_LESSON = `FROM lesson l ${PUBLISHED} JOIN enrollment e ON e.course_id = l.course_id AND e.user_id = ?1`;

function recordStatement(db: D1Database, user: UserId, write: ProgressWrite, now: Millis, source: ActivitySource): D1PreparedStatement {
  const { event } = write;
  switch (event.kind) {
    case 'read':
      return db
        .prepare(
          `INSERT INTO progress (user_id, lesson_id, status, last_block_id, completed_at, updated_at)
           SELECT ?1, l.id, 'in_progress', ?3, NULL, ?4 ${ENROLLED_LESSON} WHERE l.id = ?2 AND ${hasBlock(3)}
           ON CONFLICT(user_id, lesson_id) DO UPDATE SET last_block_id = excluded.last_block_id, updated_at = excluded.updated_at,
             status = CASE WHEN progress.status = 'complete' THEN 'complete' ELSE 'in_progress' END`,
        )
        .bind(user, write.lesson, event.block, now);
    case 'complete':
      return db
        .prepare(
          `INSERT INTO progress (user_id, lesson_id, status, last_block_id, completed_at, updated_at)
           SELECT ?1, l.id, 'complete', NULL, ?3, ?3 ${ENROLLED_LESSON} WHERE l.id = ?2
           ON CONFLICT(user_id, lesson_id) DO UPDATE SET status = 'complete',
             completed_at = COALESCE(progress.completed_at, excluded.completed_at), updated_at = excluded.updated_at`,
        )
        .bind(user, write.lesson, now);
    case 'attempt':
      return db
        .prepare(
          `INSERT OR IGNORE INTO quiz_attempt (id, user_id, quiz_item_id, chosen, correct, source, created_at)
           SELECT ?1 || ':' || ?5, ?1, q.id, ?4, q.correct = ?4, ?7, ?6
             FROM quiz_item q JOIN lesson l ON l.id = q.lesson_id ${PUBLISHED} JOIN enrollment e ON e.course_id = l.course_id AND e.user_id = ?1
            WHERE q.lesson_id = ?2 AND q.id = ?2 || '#' || ?3`,
        )
        .bind(user, write.lesson, event.item, event.chosen, event.attemptId, now, source);
  }
}

type ProgressOutcome = 'ok' | 'not_found' | 'not_enrolled';

export async function recordProgress(
  db: D1Database,
  user: UserId,
  write: ProgressWrite,
  now: Millis,
  source: ActivitySource,
): Promise<ProgressOutcome> {
  const { meta } = await recordStatement(db, user, write, now, source).run();
  return meta.changes > 0 ? 'ok' : whyNoRowChanged(db, user, write);
}

async function whyNoRowChanged(db: D1Database, user: UserId, write: ProgressWrite): Promise<ProgressOutcome> {
  const item = write.event.kind === 'attempt' ? `${write.lesson}#${write.event.item}` : null;
  const block = write.event.kind === 'read' ? write.event.block : null;
  const found = await db
    .prepare(
      `SELECT (SELECT count(*) FROM lesson l ${PUBLISHED} WHERE l.id = ?2) AS lesson,
              (SELECT count(*) FROM quiz_item WHERE id = ?3) AS item,
              (SELECT count(*) FROM lesson l WHERE l.id = ?2 AND ${hasBlock(4)}) AS block,
              (SELECT count(*) ${ENROLLED_LESSON} WHERE l.id = ?2) AS enrolled`,
    )
    .bind(user, write.lesson, item, block)
    .first<{ lesson: number; item: number; block: number; enrolled: number }>();
  if (!found || found.lesson === 0 || (item !== null && found.item === 0) || (block !== null && found.block === 0)) return 'not_found';
  return found.enrolled === 0 ? 'not_enrolled' : 'ok';
}

interface EnrollmentRow {
  course_id: string;
  slug: string;
  title: string;
  pace_json: string;
  started_at: number;
}
interface LessonRow {
  course_id: string;
  slug: string;
  title: string;
  position: number;
}
interface ProgressDbRow {
  course_id: string;
  slug: string;
  status: 'in_progress' | 'complete';
  last_block_id: string | null;
  completed_at: number | null;
  updated_at: number;
}
interface QuizTotalRow {
  course_id: string;
  attempts: number;
  correct: number;
}

export async function learnerCourses(db: D1Database, user: UserId, now: Millis, only?: CourseSlug): Promise<CourseProgress[]> {
  const scope = `JOIN course c ON c.id = %COURSE% AND c.status = 'published' AND (?2 IS NULL OR c.slug = ?2)`;
  const course = (column: string) => scope.replace('%COURSE%', column);
  const [enrollments, lessons, progress, quiz] = await db.batch([
    db
      .prepare(
        `SELECT e.course_id, c.slug, c.title, e.pace_json, e.started_at
           FROM enrollment e ${course('e.course_id')} WHERE e.user_id = ?1 ORDER BY e.started_at, c.slug`,
      )
      .bind(user, only ?? null),
    db
      .prepare(
        `SELECT l.course_id, l.slug, l.title, l.position
           FROM lesson l ${course('l.course_id')} AND l.version = c.current_version
           JOIN enrollment e ON e.course_id = c.id AND e.user_id = ?1
          ORDER BY l.course_id, l.position`,
      )
      .bind(user, only ?? null),
    db
      .prepare(
        `SELECT l.course_id, l.slug, p.status, p.last_block_id, p.completed_at, p.updated_at
           FROM progress p JOIN lesson l ON l.id = p.lesson_id ${course('l.course_id')}
          WHERE p.user_id = ?1 AND p.status <> 'not_started'`,
      )
      .bind(user, only ?? null),
    db
      .prepare(
        `SELECT l.course_id, count(*) AS attempts, sum(a.correct) AS correct
           FROM quiz_attempt a JOIN quiz_item q ON q.id = a.quiz_item_id JOIN lesson l ON l.id = q.lesson_id ${course('l.course_id')}
          WHERE a.user_id = ?1 GROUP BY l.course_id`,
      )
      .bind(user, only ?? null),
  ]);

  const group = <T extends { course_id: string }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r.course_id, [...(m.get(r.course_id) ?? []), r]);
    return m;
  };
  const lessonsBy = group((lessons as D1Result<LessonRow>).results);
  const progressBy = group((progress as D1Result<ProgressDbRow>).results);
  const quizBy = new Map((quiz as D1Result<QuizTotalRow>).results.map((r) => [r.course_id, r]));

  return (enrollments as D1Result<EnrollmentRow>).results.flatMap((e) => {
    const current = (lessonsBy.get(e.course_id) ?? []).map((l) => ({
      slug: LessonSlug.parse(l.slug),
      title: l.title,
      position: l.position + 1,
    }));
    if (current.length === 0) return [];
    const rows: ProgressRow[] = (progressBy.get(e.course_id) ?? []).map((p) => ({
      slug: LessonSlug.parse(p.slug),
      status: p.status,
      lastBlock: p.last_block_id === null ? null : BlockId.parse(p.last_block_id),
      completedAt: p.completed_at === null ? null : millis(p.completed_at),
      updatedAt: millis(p.updated_at),
    }));
    const totals = quizBy.get(e.course_id);
    return [
      courseProgress({
        enrollment: {
          course: { id: CourseId.parse(e.course_id), slug: CourseSlug.parse(e.slug), title: e.title },
          pace: Pace.parse(JSON.parse(e.pace_json)),
          startedAt: millis(e.started_at),
        },
        current,
        rows,
        quiz: { attempts: totals?.attempts ?? 0, correct: totals?.correct ?? 0 },
        now,
      }),
    ];
  });
}

export async function deleteUser(db: D1Database, user: UserId): Promise<void> {
  await db.prepare(`DELETE FROM user WHERE id = ?1`).bind(user).run();
}
