import type { Judge } from '~/ai';
import {
  type Chunk,
  type ChunkId,
  type ClaimId,
  type CourseMeta,
  type DraftCourse,
  type Lesson,
  type LessonSlug,
  type LessonVerification,
  type OptionId,
  type QuizItem,
  type VerificationCounts,
  equationClaimId,
  lessonRowId,
  qualifiedClaimId,
  summarize,
  withCounts,
} from '~/domain';
import {
  type Acceptance,
  type Blocker,
  type GateResult,
  type LessonState,
  type SchemaError,
  VERIFIER_VERSION,
  checkLesson,
  mergeAcceptances,
  publishGate,
} from '~/verify';
import { courseStatements } from './course-store';
import { type Stmt, runStatements, stmt } from './statements';

// Rows are validated when written (import parses DraftCourse, edits touch one checked field), so
// reads JSON.parse and cast instead of running Zod on the request path.

interface CourseRow {
  id: string;
  owner_user_id: string | null;
  source_kind: string;
  status: 'draft' | 'published' | 'hidden';
  current_version: number | null;
  version: number;
  published_at: number | null;
  rev: number;
  meta_json: string | null;
  doc_ids_json: string | null;
}

interface LessonRow {
  id: string;
  slug: string;
  position: number;
  title: string;
  blocks_json: string;
  youtube_id: string | null;
  prerequisites_json: string;
  allowed_cites_json: string;
}

interface QuizRow {
  id: string;
  lesson_id: string;
  stem: string;
  options_json: string;
  correct: string;
  explanation: string;
  cites_json: string;
}

interface CheckRow {
  lesson_id: string;
  input_sha: string;
  report_json: string;
  judge_json: string | null;
  checked_at: number;
}

interface AcceptRow {
  claim_id: string;
  claim_text: string;
  reason: string;
}

interface ChunkRow {
  id: string;
  doc_id: string;
  page: number;
  ordinal: number;
  kind: Chunk['kind'];
  md: string;
  flags_json: string;
  doc_title: string;
  doc_url: string | null;
}

export interface Passage {
  chunk: Chunk;
  doc: { id: string; title: string; url: string | null };
}

/** The version a creator works on: the draft if there is one, else the current published version. */
interface Working {
  courseId: string;
  version: number;
  draft: boolean;
  rev: number;
  status: CourseRow['status'];
  publishedVersion: number | null;
  meta: CourseMeta;
  docIdsJson: string;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const quizShortId = (row: QuizRow) => row.id.slice(row.lesson_id.length + 1);

/** Hashed from the stored strings, so a check and a later read agree without re-serializing. */
function inputSha(docIdsJson: string, lesson: LessonRow, quiz: readonly QuizRow[]): Promise<string> {
  return sha256Hex(
    JSON.stringify([
      VERIFIER_VERSION,
      docIdsJson,
      lesson.allowed_cites_json,
      lesson.blocks_json,
      quiz.map((q) => [quizShortId(q), q.stem, q.options_json, q.correct, q.explanation, q.cites_json]),
    ]),
  );
}

function toLesson(row: LessonRow, quiz: readonly QuizRow[]): Lesson {
  return {
    slug: row.slug as LessonSlug,
    title: row.title,
    youtubeId: row.youtube_id,
    prerequisites: JSON.parse(row.prerequisites_json),
    allowedCites: JSON.parse(row.allowed_cites_json),
    blocks: JSON.parse(row.blocks_json),
    quiz: quiz.map(
      (q) =>
        ({
          id: quizShortId(q),
          stem: q.stem,
          options: JSON.parse(q.options_json),
          correct: q.correct,
          explanation: q.explanation,
          cites: JSON.parse(q.cites_json),
        }) as QuizItem,
    ),
  } as Lesson;
}

function toPassage(r: ChunkRow): Passage {
  return {
    chunk: { id: r.id as ChunkId, page: r.page, ordinal: r.ordinal, kind: r.kind, md: r.md, flags: JSON.parse(r.flags_json) },
    doc: { id: r.doc_id, title: r.doc_title, url: r.doc_url },
  };
}

function acceptancesFor(lesson: string, rows: readonly AcceptRow[]): Acceptance[] {
  const prefix = `${lesson}/`;
  return rows
    .filter((r) => r.claim_id.startsWith(prefix))
    .map((r) => ({ claimId: r.claim_id.slice(prefix.length) as ClaimId, text: r.claim_text, reason: r.reason }));
}

function stateOf(sha: string, check: CheckRow | undefined, accepted: readonly Acceptance[], row: LessonRow): LessonState {
  if (!check) return { kind: 'unchecked' };
  if (check.input_sha !== sha) return { kind: 'stale' };
  return {
    kind: 'fresh',
    verification: mergeAcceptances(JSON.parse(check.report_json) as LessonVerification, accepted, { blocks: JSON.parse(row.blocks_json) }),
    judge: check.judge_json === null ? null : JSON.parse(check.judge_json),
    checkedAt: check.checked_at,
  };
}

const first = <T>(r: D1Result) => (r.results as T[])[0];
const all = <T>(r: D1Result) => r.results as T[];

async function working(db: D1Database, owner: string, slug: string): Promise<Working | null> {
  const row = await db
    .prepare(
      `SELECT c.id, c.owner_user_id, c.source_kind, c.status, c.current_version,
              v.version, v.published_at, v.rev, v.meta_json, v.doc_ids_json
         FROM course c JOIN course_version v ON v.course_id = c.id
        WHERE c.id = ?1 AND c.owner_user_id = ?2 AND (v.published_at IS NULL OR v.version = c.current_version)
        ORDER BY v.published_at IS NULL DESC LIMIT 1`,
    )
    .bind(slug, owner)
    .first<CourseRow>();
  if (!row || row.meta_json === null || row.doc_ids_json === null) return null;
  return {
    courseId: row.id,
    version: row.version,
    draft: row.published_at === null,
    rev: row.rev,
    status: row.status,
    publishedVersion: row.current_version,
    meta: JSON.parse(row.meta_json),
    docIdsJson: row.doc_ids_json,
  };
}

// --- import -------------------------------------------------------------------------------------

export type ImportResult = { kind: 'created' | 'replaced'; slug: string } | { kind: 'conflict'; errors: SchemaError[] };

export async function importDraft(
  db: D1Database,
  owner: string,
  course: DraftCourse,
  sourceKind: 'import' | 'mcp' | 'pdf',
): Promise<ImportResult> {
  const slug = course.meta.slug;
  const docIds = JSON.stringify(course.sources.map((d) => d.id));
  const [existing, storedDocs, stored] = await db.batch([
    db.prepare(`SELECT owner_user_id, source_kind FROM course WHERE id = ?1`).bind(slug),
    db.prepare(`SELECT id, sha256, page_count, macros_json FROM source_doc WHERE id IN (SELECT value FROM json_each(?1))`).bind(docIds),
    db.prepare(`SELECT id, doc_id, page, kind, md FROM source_chunk WHERE doc_id IN (SELECT value FROM json_each(?1))`).bind(docIds),
  ]);
  const row = first<{ owner_user_id: string | null; source_kind: string }>(existing!);
  if (row && (row.source_kind === 'seed' || row.owner_user_id !== owner)) {
    return { kind: 'conflict', errors: [{ path: 'meta.slug', message: `The slug ${slug} belongs to another course. Choose another slug.` }] };
  }

  const errors = sourceConflicts(course, all<StoredDoc>(storedDocs!), all<StoredChunk>(stored!));
  if (errors.length > 0) return { kind: 'conflict', errors };

  await runStatements(db, courseStatements({ kind: 'draft', course, ownerUserId: owner, sourceKind }));
  return { kind: row ? 'replaced' : 'created', slug };
}

interface StoredDoc {
  id: string;
  sha256: string;
  page_count: number;
  macros_json: string;
}

interface StoredChunk {
  id: string;
  doc_id: string;
  page: number;
  kind: string;
  md: string;
}

const sameMacros = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);

/** A stored source doc never changes, because published reports cite its chunks by id. */
function sourceConflicts(course: DraftCourse, docs: readonly StoredDoc[], stored: readonly StoredChunk[]): SchemaError[] {
  const errors: SchemaError[] = [];
  course.sources.forEach((doc, i) => {
    const message = `Source doc ${doc.id} is already stored with different text. Stored sources do not change: copy its chunks exactly, or use the sha256 of a different file.`;
    const storedDoc = docs.find((d) => d.id === doc.id);
    if (storedDoc) {
      if (storedDoc.sha256 !== doc.sha256) errors.push({ path: `sources.${i}.sha256`, message });
      if (storedDoc.page_count !== doc.pageCount) errors.push({ path: `sources.${i}.pageCount`, message });
      if (!sameMacros(JSON.parse(storedDoc.macros_json), doc.macros)) errors.push({ path: `sources.${i}.macros`, message });
    }
    const mine = stored.filter((c) => c.doc_id === doc.id);
    if (mine.length === 0) return;
    const byId = new Map(mine.map((c) => [c.id, c]));
    if (mine.length !== doc.chunks.length || doc.chunks.some((c) => !byId.has(c.id))) {
      errors.push({ path: `sources.${i}.chunks`, message });
      return;
    }
    doc.chunks.forEach((c, j) => {
      const s = byId.get(c.id)!;
      if (s.page !== c.page) errors.push({ path: `sources.${i}.chunks.${j}.page`, message });
      else if (s.kind !== c.kind) errors.push({ path: `sources.${i}.chunks.${j}.kind`, message });
      else if (s.md !== c.md) errors.push({ path: `sources.${i}.chunks.${j}.md`, message });
    });
  });
  return errors;
}

// --- reading one lesson -------------------------------------------------------------------------

interface LessonRead {
  row: LessonRow;
  quiz: QuizRow[];
  check: CheckRow | undefined;
  accepted: Acceptance[];
  passages: Map<ChunkId, Passage>;
  macros: Record<string, string>;
  sha: string;
}

const CITED = `(SELECT value FROM lesson l, json_each(l.allowed_cites_json) WHERE l.id = ?1
                UNION SELECT c.value FROM lesson l, json_each(l.blocks_json) b, json_each(b.value, '$.cites') c WHERE l.id = ?1
                UNION SELECT c.value FROM quiz_item q, json_each(q.cites_json) c WHERE q.lesson_id = ?1)`;

/** The lesson, its quiz, its stored report and acceptances, and only the chunks it names. */
async function readLesson(db: D1Database, courseId: string, version: number, docIdsJson: string, slug: string): Promise<LessonRead | null> {
  const id = lessonRowId(courseId as never, version, slug as never);
  const [lesson, quiz, check, accepted, chunks, docs] = await db.batch([
    db.prepare(`SELECT * FROM lesson WHERE id = ?1`).bind(id),
    db.prepare(`SELECT * FROM quiz_item WHERE lesson_id = ?1 ORDER BY position`).bind(id),
    db.prepare(`SELECT * FROM lesson_check WHERE lesson_id = ?1`).bind(id),
    db
      .prepare(`SELECT claim_id, claim_text, reason FROM accepted_claim WHERE course_id = ?1 AND version = ?2 AND substr(claim_id, 1, length(?3) + 1) = ?3 || '/'`)
      .bind(courseId, version, slug),
    db
      .prepare(
        `SELECT ch.id, ch.doc_id, ch.page, ch.ordinal, ch.kind, ch.md, ch.flags_json, d.title AS doc_title, d.url AS doc_url
           FROM source_chunk ch JOIN source_doc d ON d.id = ch.doc_id
          WHERE ch.doc_id IN (SELECT value FROM json_each(?2)) AND ch.id IN ${CITED}
          ORDER BY ch.doc_id, ch.page, ch.ordinal`,
      )
      .bind(id, docIdsJson),
    db
      .prepare(`SELECT d.macros_json FROM source_doc d JOIN json_each(?1) j ON j.value = d.id ORDER BY j.key`)
      .bind(docIdsJson),
  ]);
  const row = first<LessonRow>(lesson!);
  if (!row) return null;
  const quizRows = all<QuizRow>(quiz!);
  return {
    row,
    quiz: quizRows,
    check: first<CheckRow>(check!),
    accepted: acceptancesFor(slug, all<AcceptRow>(accepted!)),
    passages: new Map(all<ChunkRow>(chunks!).map((r) => [r.id as ChunkId, toPassage(r)])),
    macros: Object.assign({}, ...all<{ macros_json: string }>(docs!).map((d) => JSON.parse(d.macros_json))),
    sha: await inputSha(docIdsJson, row, quizRows),
  };
}

// --- review -------------------------------------------------------------------------------------

export interface LessonSummary {
  slug: LessonSlug;
  title: string;
  state: LessonState['kind'];
  counts: VerificationCounts | null;
}

/** A blocker with what the creator needs to find it: the lesson's title and the sentence, equation, or quiz stem it names. */
export type DescribedBlocker = Blocker & { lessonTitle: string; subject: string | null; answerKey: OptionId | null };

function describeBlocker(b: Blocker, row: LessonRow, state: LessonState, quiz: readonly QuizRow[]): DescribedBlocker {
  const base = { lessonTitle: row.title, subject: null, answerKey: null };
  switch (b.kind) {
    case 'contradicted':
    case 'unsupported': {
      const claim = state.kind === 'fresh' ? state.verification.claims.find((c) => c.claimId === b.claimId) : undefined;
      const equation = (JSON.parse(row.blocks_json) as Lesson['blocks']).find((x) => x.kind === 'equation' && equationClaimId(x.id) === b.claimId);
      return { ...b, ...base, subject: claim?.text ?? (equation?.kind === 'equation' ? equation.latex : null) };
    }
    case 'quiz-disagrees': {
      const q = quiz.find((x) => quizShortId(x) === b.quizItemId);
      return { ...b, ...base, subject: q?.stem ?? null, answerKey: (q?.correct as OptionId | undefined) ?? null };
    }
    default:
      return { ...b, ...base };
  }
}

export interface CourseReview {
  slug: string;
  meta: CourseMeta;
  version: number;
  draft: boolean;
  rev: number;
  status: CourseRow['status'];
  publishedVersion: number | null;
  lessons: LessonSummary[];
  /** Over fresh lessons only. */
  counts: VerificationCounts;
  gate: GateResult;
  /** The gate's blockers, in its order, described. Empty when the gate is open. */
  blockers: DescribedBlocker[];
}

async function reviewOf(db: D1Database, w: Working): Promise<CourseReview> {
  const [lessons, quiz, checks, accepted] = await db.batch([
    db.prepare(`SELECT * FROM lesson WHERE course_id = ?1 AND version = ?2 ORDER BY position`).bind(w.courseId, w.version),
    db
      .prepare(`SELECT q.* FROM quiz_item q JOIN lesson l ON l.id = q.lesson_id WHERE l.course_id = ?1 AND l.version = ?2 ORDER BY q.lesson_id, q.position`)
      .bind(w.courseId, w.version),
    db
      .prepare(`SELECT k.* FROM lesson_check k JOIN lesson l ON l.id = k.lesson_id WHERE l.course_id = ?1 AND l.version = ?2`)
      .bind(w.courseId, w.version),
    db.prepare(`SELECT claim_id, claim_text, reason FROM accepted_claim WHERE course_id = ?1 AND version = ?2`).bind(w.courseId, w.version),
  ]);
  const quizBy = new Map<string, QuizRow[]>();
  for (const q of all<QuizRow>(quiz!)) quizBy.set(q.lesson_id, [...(quizBy.get(q.lesson_id) ?? []), q]);
  const checkBy = new Map(all<CheckRow>(checks!).map((c) => [c.lesson_id, c]));
  const acceptRows = all<AcceptRow>(accepted!);

  const states = await Promise.all(
    all<LessonRow>(lessons!).map(async (row) => {
      const sha = await inputSha(w.docIdsJson, row, quizBy.get(row.id) ?? []);
      return { row, state: stateOf(sha, checkBy.get(row.id), acceptancesFor(row.slug, acceptRows), row) };
    }),
  );
  const fresh = states.flatMap(({ state }) => (state.kind === 'fresh' ? [state.verification] : []));
  const gate = publishGate(states.map(({ row, state }) => ({ slug: row.slug as LessonSlug, state })));
  const bySlug = new Map(states.map((s) => [s.row.slug, s]));
  return {
    slug: w.courseId,
    meta: w.meta,
    version: w.version,
    draft: w.draft,
    rev: w.rev,
    status: w.status,
    publishedVersion: w.publishedVersion,
    lessons: states.map(({ row, state }) => ({
      slug: row.slug as LessonSlug,
      title: row.title,
      state: state.kind,
      counts: state.kind === 'fresh' ? summarize([state.verification]) : null,
    })),
    counts: summarize(fresh),
    gate,
    blockers: gate.open
      ? []
      : gate.blockers.map((b) => {
          const { row, state } = bySlug.get(b.lesson)!;
          return describeBlocker(b, row, state, quizBy.get(row.id) ?? []);
        }),
  };
}

export async function courseReview(db: D1Database, owner: string, slug: string): Promise<CourseReview | null> {
  const w = await working(db, owner, slug);
  return w ? reviewOf(db, w) : null;
}

export interface MyCourse {
  slug: string;
  title: string;
  status: CourseRow['status'];
  version: number;
  draft: boolean;
  lessonCount: number;
  counts: VerificationCounts | null;
}

/** The creator's own courses. Counts are the published report's; a draft's live counts are on its review page. */
export async function myCourses(db: D1Database, owner: string): Promise<MyCourse[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.status, v.version, v.published_at, v.meta_json,
              p.n_supported, p.n_unsupported, p.n_contradicted, p.n_unverified_equations, p.n_quiz_disagreements,
              (SELECT count(*) FROM lesson l WHERE l.course_id = c.id AND l.version = v.version) AS lesson_count
         FROM course c
         JOIN course_version v ON v.course_id = c.id AND (v.published_at IS NULL OR v.version = c.current_version)
         LEFT JOIN course_version p ON p.course_id = c.id AND p.version = c.current_version
        WHERE c.owner_user_id = ?1
          AND NOT (v.published_at IS NOT NULL AND EXISTS (SELECT 1 FROM course_version d WHERE d.course_id = c.id AND d.published_at IS NULL))
        ORDER BY c.updated_at DESC`,
    )
    .bind(owner)
    .all<{
      id: string;
      status: CourseRow['status'];
      version: number;
      published_at: number | null;
      meta_json: string;
      n_supported: number | null;
      n_unsupported: number;
      n_contradicted: number;
      n_unverified_equations: number;
      n_quiz_disagreements: number;
      lesson_count: number;
    }>();
  return results.map((r) => ({
    slug: r.id,
    title: (JSON.parse(r.meta_json) as CourseMeta).title,
    status: r.status,
    version: r.version,
    draft: r.published_at === null,
    lessonCount: r.lesson_count,
    counts:
      r.n_supported === null
        ? null
        : {
            supported: r.n_supported,
            unsupported: r.n_unsupported,
            contradicted: r.n_contradicted,
            unverifiedEquations: r.n_unverified_equations,
            quizDisagreements: r.n_quiz_disagreements,
          },
  }));
}

export interface LessonReport {
  course: { slug: string; title: string; version: number; draft: boolean };
  outline: { slug: LessonSlug; title: string }[];
  lesson: Lesson;
  state: LessonState;
  passages: ReadonlyMap<ChunkId, Passage>;
  macros: Record<string, string>;
}

export async function lessonReport(db: D1Database, owner: string, slug: string, lesson: string): Promise<LessonReport | null> {
  const w = await working(db, owner, slug);
  if (!w) return null;
  const [read, outline] = await Promise.all([
    readLesson(db, w.courseId, w.version, w.docIdsJson, lesson),
    db.prepare(`SELECT slug, title FROM lesson WHERE course_id = ?1 AND version = ?2 ORDER BY position`).bind(w.courseId, w.version).all<{ slug: LessonSlug; title: string }>(),
  ]);
  if (!read) return null;
  const state = stateOf(read.sha, read.check, read.accepted, read.row);
  return {
    course: { slug: w.courseId, title: w.meta.title, version: w.version, draft: w.draft },
    outline: outline.results,
    lesson: toLesson(read.row, read.quiz),
    state,
    passages: read.passages,
    macros: read.macros,
  };
}

// --- check --------------------------------------------------------------------------------------

export type CheckResult = { kind: 'checked' } | { kind: 'judge-unavailable'; message: string } | { kind: 'not-found' };

const UNAVAILABLE: Record<'offline' | 'rate-limited' | 'invalid', string> = {
  offline: 'The judge is not available offline. Nothing was stored; try again later.',
  'rate-limited': 'The judge hit its rate limit. Nothing was stored; wait a minute and check this lesson again.',
  invalid: 'The judge returned an answer that could not be read. Nothing was stored; check this lesson again.',
};

/** One lesson per request: its code checks and at most one judge call fit one Worker invocation. */
export async function checkDraftLesson(db: D1Database, judge: Judge, owner: string, slug: string, lesson: string, now: number): Promise<CheckResult> {
  const w = await working(db, owner, slug);
  const read = w && (await readLesson(db, w.courseId, w.version, w.docIdsJson, lesson));
  if (!read) return { kind: 'not-found' };
  let outcome;
  try {
    outcome = await checkLesson(
      {
        lesson: toLesson(read.row, read.quiz),
        chunks: new Map([...read.passages].map(([id, p]) => [id, p.chunk])),
        macros: read.macros,
      },
      judge,
    );
  } catch (e) {
    // The AI client throws on a non-429 HTTP failure so Workflow steps retry; a creator's request has no retry, so it is a 503.
    console.error('lesson check failed', e);
    return { kind: 'judge-unavailable', message: 'The judge could not be reached. Nothing was stored; check this lesson again in a minute.' };
  }
  if (outcome.kind === 'judge-unavailable') return { kind: 'judge-unavailable', message: UNAVAILABLE[outcome.reason] };
  await db
    .prepare(
      `INSERT INTO lesson_check (lesson_id, input_sha, report_json, judge_json, checked_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(lesson_id) DO UPDATE SET input_sha = excluded.input_sha, report_json = excluded.report_json,
         judge_json = excluded.judge_json, checked_at = excluded.checked_at`,
    )
    .bind(read.row.id, read.sha, JSON.stringify(outcome.verification), outcome.judge ? JSON.stringify(outcome.judge) : null, now)
    .run();
  return { kind: 'checked' };
}

// --- edits --------------------------------------------------------------------------------------

export type EditResult = { kind: 'ok' } | { kind: 'not-found' } | { kind: 'invalid'; message: string };

/**
 * Opens a draft copy of the published version, with its reports (hashes stay valid, so nothing
 * needs a re-check) and acceptances. A concurrent second copy fails the one-draft index and rolls back.
 */
function forkStatements(courseId: string, from: number, to: number): Stmt[] {
  // D1 binds JS numbers as REAL, and REAL concatenates as '2.0'.
  const newLesson = `?1 || '/v' || CAST(?3 AS INTEGER) || '/' || l.slug`;
  return [
    stmt(
      `INSERT INTO course_version (course_id, version, published_at, report_json, meta_json, doc_ids_json, rev)
       SELECT course_id, ?3, NULL, NULL, meta_json, doc_ids_json, 1 FROM course_version WHERE course_id = ?1 AND version = ?2`,
      courseId, from, to,
    ),
    stmt(
      `INSERT INTO lesson (id, course_id, version, slug, position, title, blocks_json, youtube_id, prerequisites_json, allowed_cites_json)
       SELECT ${newLesson}, l.course_id, ?3, l.slug, l.position, l.title, l.blocks_json, l.youtube_id, l.prerequisites_json, l.allowed_cites_json
         FROM lesson l WHERE l.course_id = ?1 AND l.version = ?2`,
      courseId, from, to,
    ),
    stmt(
      `INSERT INTO quiz_item (id, lesson_id, position, stem, options_json, correct, explanation, cites_json)
       SELECT ${newLesson} || substr(q.id, length(l.id) + 1), ${newLesson}, q.position, q.stem, q.options_json, q.correct, q.explanation, q.cites_json
         FROM quiz_item q JOIN lesson l ON l.id = q.lesson_id WHERE l.course_id = ?1 AND l.version = ?2`,
      courseId, from, to,
    ),
    stmt(
      `INSERT INTO lesson_check (lesson_id, input_sha, report_json, judge_json, checked_at)
       SELECT ${newLesson}, k.input_sha, k.report_json, k.judge_json, k.checked_at
         FROM lesson_check k JOIN lesson l ON l.id = k.lesson_id WHERE l.course_id = ?1 AND l.version = ?2`,
      courseId, from, to,
    ),
    stmt(
      `INSERT INTO accepted_claim (course_id, version, claim_id, reason, accepted_at, claim_text)
       SELECT course_id, ?3, claim_id, reason, accepted_at, claim_text FROM accepted_claim WHERE course_id = ?1 AND version = ?2`,
      courseId, from, to,
    ),
  ];
}

async function ensureDraft(db: D1Database, owner: string, slug: string): Promise<Working | null> {
  const w = await working(db, owner, slug);
  if (!w || w.draft) return w;
  try {
    await runStatements(db, forkStatements(w.courseId, w.version, w.version + 1));
  } catch (e) {
    // Another request opened the draft first; use it.
    const again = await working(db, owner, slug);
    if (again?.draft) return again;
    throw e;
  }
  return working(db, owner, slug);
}

const bumpRev = (w: Working) =>
  stmt(`UPDATE course_version SET rev = rev + 1 WHERE course_id = ?1 AND version = ?2 AND published_at IS NULL`, w.courseId, w.version);

const BLOCK_FIELD = { prose: 'md', equation: 'latex', code: 'code' } as const;

/** Replaces the text of one block (prose md, equation latex, or code); cites are unchanged. */
export async function editBlock(db: D1Database, owner: string, slug: string, lesson: string, blockId: string, text: string): Promise<EditResult> {
  const value = text.replaceAll('\r\n', '\n').trim();
  if (value === '') return { kind: 'invalid', message: 'A block cannot be empty.' };
  const w = await ensureDraft(db, owner, slug);
  if (!w) return { kind: 'not-found' };
  const id = lessonRowId(w.courseId as never, w.version, lesson as never);
  const row = await db.prepare(`SELECT blocks_json FROM lesson WHERE id = ?1`).bind(id).first<{ blocks_json: string }>();
  if (!row) return { kind: 'not-found' };
  const blocks = JSON.parse(row.blocks_json) as Lesson['blocks'];
  const block = blocks.find((b) => b.id === blockId);
  if (!block) return { kind: 'not-found' };
  const edited = blocks.map((b) => (b.id === blockId ? { ...b, [BLOCK_FIELD[b.kind]]: value } : b));
  await runStatements(db, [stmt(`UPDATE lesson SET blocks_json = ?2 WHERE id = ?1`, id, JSON.stringify(edited)), bumpRev(w)]);
  return { kind: 'ok' };
}

const YOUTUBE_ID = /^[\w-]{11}$/;

/** youtu.be/<id>, youtube.com/watch?v=<id>, /embed/<id>, /shorts/<id>. */
export function youtubeId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^(www|m)\./, '');
  const path = u.pathname.split('/').filter(Boolean);
  const id =
    host === 'youtu.be'
      ? path[0]
      : host === 'youtube.com' || host === 'youtube-nocookie.com'
        ? path[0] === 'watch'
          ? u.searchParams.get('v')
          : path[0] === 'embed' || path[0] === 'shorts'
            ? path[1]
            : undefined
        : undefined;
  return id && YOUTUBE_ID.test(id) ? id : null;
}

export async function setYoutube(db: D1Database, owner: string, slug: string, lesson: string, url: string): Promise<EditResult> {
  const id = url.trim() === '' ? null : youtubeId(url);
  if (id === null && url.trim() !== '') {
    return { kind: 'invalid', message: 'Paste a YouTube link: youtu.be/…, youtube.com/watch?v=…, /embed/…, or /shorts/….' };
  }
  const w = await ensureDraft(db, owner, slug);
  if (!w) return { kind: 'not-found' };
  const row = lessonRowId(w.courseId as never, w.version, lesson as never);
  const [res] = await db.batch(
    [stmt(`UPDATE lesson SET youtube_id = ?2 WHERE id = ?1`, row, id), bumpRev(w)].map((s) => db.prepare(s.sql).bind(...s.params)),
  );
  return res!.meta.changes > 0 ? { kind: 'ok' } : { kind: 'not-found' };
}

/** Accepts one unsupported sentence or judged-unsupported equation of a fresh report, bound to its current text. */
export async function acceptClaim(db: D1Database, owner: string, slug: string, lesson: string, claim: string, reason: string, now: number): Promise<EditResult> {
  const why = reason.trim();
  if (why === '') return { kind: 'invalid', message: 'Write why this sentence may stay without a source.' };
  if (why.length > 500) return { kind: 'invalid', message: 'Keep the reason under 500 characters.' };
  const w = await ensureDraft(db, owner, slug);
  const read = w && (await readLesson(db, w.courseId, w.version, w.docIdsJson, lesson));
  if (!w || !read) return { kind: 'not-found' };
  const state = stateOf(read.sha, read.check, read.accepted, read.row);
  if (state.kind !== 'fresh') return { kind: 'invalid', message: 'Check this lesson again before you accept a sentence.' };

  const sentence = state.verification.claims.find((c) => c.claimId === claim);
  const equation = state.verification.equations.find((e) => equationClaimId(e.blockId) === claim);
  const latex = equation && toLesson(read.row, read.quiz).blocks.find((b) => b.id === equation.blockId);
  const text =
    sentence?.label === 'unsupported'
      ? sentence.text
      : equation?.judged === 'unsupported' && latex?.kind === 'equation'
        ? latex.latex
        : null;
  if (text === null) return { kind: 'invalid', message: 'Only an unsupported sentence or equation can be accepted.' };

  await runStatements(db, [
    stmt(
      `INSERT INTO accepted_claim (course_id, version, claim_id, reason, accepted_at, claim_text) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(course_id, version, claim_id) DO UPDATE SET reason = excluded.reason, accepted_at = excluded.accepted_at,
         claim_text = excluded.claim_text`,
      w.courseId, w.version, qualifiedClaimId(lesson as LessonSlug, claim as ClaimId), why, now, text,
    ),
    bumpRev(w),
  ]);
  return { kind: 'ok' };
}

// --- publish ------------------------------------------------------------------------------------

export type PublishResult =
  | { kind: 'published'; version: number }
  | { kind: 'blocked'; blockers: readonly DescribedBlocker[] }
  | { kind: 'changed' }
  | { kind: 'nothing-to-publish' }
  | { kind: 'not-found' };

/** The only writer of `published_at`. Every statement after the first applies only if the first won the rev compare. */
export async function publishDraft(db: D1Database, owner: string, slug: string, rev: number, now: number): Promise<PublishResult> {
  const w = await working(db, owner, slug);
  if (!w) return { kind: 'not-found' };
  if (!w.draft) return { kind: 'nothing-to-publish' };
  if (w.rev !== rev) return { kind: 'changed' };
  const review = await reviewOf(db, w);
  if (!review.gate.open) return { kind: 'blocked', blockers: review.blockers };

  const report = review.gate.report;
  const accepted = report.lessons.flatMap((l) => [
    ...l.claims.filter((c) => c.accepted).map((c) => qualifiedClaimId(l.lesson, c.claimId)),
    ...l.equations.filter((e) => e.accepted).map((e) => qualifiedClaimId(l.lesson, equationClaimId(e.blockId))),
  ]);
  const won = `EXISTS (SELECT 1 FROM course_version WHERE course_id = ?1 AND version = ?2 AND published_at = ?3)`;
  const m = w.meta;
  const [cas] = await db.batch(
    [
      stmt(
        `UPDATE course_version SET published_at = ?3, report_json = ?5 WHERE course_id = ?1 AND version = ?2 AND published_at IS NULL AND rev = ?4`,
        w.courseId, w.version, now, rev, JSON.stringify(withCounts(report)),
      ),
      stmt(
        `UPDATE course SET status = 'published', current_version = ?2, title = ?4, summary = ?5, tags_json = ?6,
           target_background = ?7, prerequisites_note = ?8, updated_at = ?3
         WHERE id = ?1 AND ${won}`,
        w.courseId, w.version, now, m.title, m.summary, JSON.stringify(m.tags), m.targetBackground, m.prerequisitesNote,
      ),
      stmt(`DELETE FROM course_source WHERE course_id = ?1 AND ${won}`, w.courseId, w.version, now),
      stmt(
        `INSERT INTO course_source (course_id, doc_id, position) SELECT ?1, value, key FROM json_each(?4) WHERE ${won}`,
        w.courseId, w.version, now, w.docIdsJson,
      ),
      stmt(
        `DELETE FROM accepted_claim WHERE course_id = ?1 AND version = ?2 AND claim_id NOT IN (SELECT value FROM json_each(?4)) AND ${won}`,
        w.courseId, w.version, now, JSON.stringify(accepted),
      ),
    ].map((s) => db.prepare(s.sql).bind(...s.params)),
  );
  return cas!.meta.changes > 0 ? { kind: 'published', version: w.version } : { kind: 'changed' };
}

// --- readers ------------------------------------------------------------------------------------

export interface ReaderLesson {
  course: { id: string; slug: string; title: string; summary: string; version: number; counts: VerificationCounts };
  outline: { slug: LessonSlug; title: string }[];
  lesson: Lesson;
  verification: LessonVerification;
  passages: ReadonlyMap<ChunkId, Passage>;
  macros: Record<string, string>;
}

export type PublishedLookup<T> = { kind: 'seed' } | { kind: 'missing' } | { kind: 'found'; value: T };

interface PublishedRow {
  id: string;
  title: string;
  summary: string;
  tags_json: string;
  target_background: string;
  prerequisites_note: string | null;
  source_kind: string;
  status: string;
  version: number | null;
  doc_ids_json: string | null;
  n_supported: number;
  n_unsupported: number;
  n_contradicted: number;
  n_unverified_equations: number;
  n_quiz_disagreements: number;
}

const countsOf = (r: PublishedRow): VerificationCounts => ({
  supported: r.n_supported,
  unsupported: r.n_unsupported,
  contradicted: r.n_contradicted,
  unverifiedEquations: r.n_unverified_equations,
  quizDisagreements: r.n_quiz_disagreements,
});

async function publishedRow(db: D1Database, slug: string): Promise<PublishedLookup<PublishedRow & { version: number; doc_ids_json: string }>> {
  const row = await db
    .prepare(
      `SELECT c.id, c.title, c.summary, c.tags_json, c.target_background, c.prerequisites_note, c.source_kind, c.status,
              v.version, v.doc_ids_json, v.n_supported, v.n_unsupported, v.n_contradicted, v.n_unverified_equations, v.n_quiz_disagreements
         FROM course c LEFT JOIN course_version v ON v.course_id = c.id AND v.version = c.current_version
        WHERE c.id = ?1`,
    )
    .bind(slug)
    .first<PublishedRow>();
  if (!row) return { kind: 'missing' };
  if (row.source_kind === 'seed') return { kind: 'seed' };
  if (row.status !== 'published' || row.version === null || row.doc_ids_json === null) return { kind: 'missing' };
  return { kind: 'found', value: row as PublishedRow & { version: number; doc_ids_json: string } };
}

export async function publishedLesson(db: D1Database, slug: string, lesson: string): Promise<PublishedLookup<ReaderLesson>> {
  const found = await publishedRow(db, slug);
  if (found.kind !== 'found') return found;
  const c = found.value;
  const [read, extra] = await Promise.all([
    readLesson(db, c.id, c.version, c.doc_ids_json, lesson),
    db.batch([
      db.prepare(`SELECT slug, title FROM lesson WHERE course_id = ?1 AND version = ?2 ORDER BY position`).bind(c.id, c.version),
      db
        .prepare(
          `SELECT r.value AS report FROM course_version v, json_each(v.report_json, '$.lessons') r
            WHERE v.course_id = ?1 AND v.version = ?2 AND json_extract(r.value, '$.lesson') = ?3`,
        )
        .bind(c.id, c.version, lesson),
    ]),
  ]);
  const report = first<{ report: string }>(extra[1]!);
  if (!read || !report) return { kind: 'missing' };
  return {
    kind: 'found',
    value: {
      course: { id: c.id, slug: c.id, title: c.title, summary: c.summary, version: c.version, counts: countsOf(c) },
      outline: all<{ slug: LessonSlug; title: string }>(extra[0]!),
      lesson: toLesson(read.row, read.quiz),
      verification: JSON.parse(report.report),
      passages: read.passages,
      macros: read.macros,
    },
  };
}

export interface PublishedCourse {
  slug: string;
  title: string;
  summary: string;
  tags: string[];
  targetBackground: CourseMeta['targetBackground'];
  prerequisitesNote: string | null;
  counts: VerificationCounts;
  sources: { title: string; url: string | null; license: string }[];
  lessons: { slug: LessonSlug; title: string; prerequisites: LessonSlug[] }[];
}

export async function publishedCourse(db: D1Database, slug: string): Promise<PublishedLookup<PublishedCourse>> {
  const found = await publishedRow(db, slug);
  if (found.kind !== 'found') return found;
  const c = found.value;
  const [sources, lessons] = await db.batch([
    db
      .prepare(`SELECT d.title, d.url, d.license FROM source_doc d JOIN json_each(?1) j ON j.value = d.id ORDER BY j.key`)
      .bind(c.doc_ids_json),
    db.prepare(`SELECT slug, title, prerequisites_json FROM lesson WHERE course_id = ?1 AND version = ?2 ORDER BY position`).bind(c.id, c.version),
  ]);
  return {
    kind: 'found',
    value: {
      slug: c.id,
      title: c.title,
      summary: c.summary,
      tags: JSON.parse(c.tags_json),
      targetBackground: c.target_background as CourseMeta['targetBackground'],
      prerequisitesNote: c.prerequisites_note,
      counts: countsOf(c),
      sources: all<{ title: string; url: string | null; license: string }>(sources!),
      lessons: all<{ slug: LessonSlug; title: string; prerequisites_json: string }>(lessons!).map((l) => ({
        slug: l.slug,
        title: l.title,
        prerequisites: JSON.parse(l.prerequisites_json),
      })),
    },
  };
}
