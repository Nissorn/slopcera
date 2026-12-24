import type { Judge, OutlineLesson } from '~/ai';
import {
  type Background,
  type Block,
  type Chunk,
  type ChunkId,
  type ClaimId,
  CourseId,
  type CourseMeta,
  type DraftCourse,
  Lesson,
  type LessonSlug,
  type LessonVerification,
  type OptionId,
  type QuizItem,
  type SourceDoc,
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
  type LessonCheck,
  type LessonState,
  type SchemaError,
  VERIFIER_VERSION,
  checkLesson,
  mergeAcceptances,
  publishGate,
} from '~/verify';
import { courseStatements } from './course-store';
import {
  type LessonRow,
  type Passage,
  type QuizRow,
  all,
  countsOf,
  first,
  lessonContent,
  lessonContentQueries,
  quizShortId,
  toLesson,
} from './lesson-rows';
import { type Stmt, runStatements, stmt } from './statements';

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

interface Working {
  courseId: CourseId;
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
    courseId: CourseId.parse(row.id),
    version: row.version,
    draft: row.published_at === null,
    rev: row.rev,
    status: row.status,
    publishedVersion: row.current_version,
    meta: JSON.parse(row.meta_json),
    docIdsJson: row.doc_ids_json,
  };
}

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

interface LessonRead {
  row: LessonRow;
  quiz: QuizRow[];
  check: CheckRow | undefined;
  accepted: Acceptance[];
  passages: Map<ChunkId, Passage>;
  macros: Record<string, string>;
  sha: string;
}

async function readLesson(db: D1Database, courseId: CourseId, version: number, docIdsJson: string, slug: LessonSlug): Promise<LessonRead | null> {
  const id = lessonRowId(courseId, version, slug);
  const results = await db.batch([
    ...lessonContentQueries(db, id, docIdsJson),
    db.prepare(`SELECT * FROM lesson_check WHERE lesson_id = ?1`).bind(id),
    db
      .prepare(`SELECT claim_id, claim_text, reason FROM accepted_claim WHERE course_id = ?1 AND version = ?2 AND substr(claim_id, 1, length(?3) + 1) = ?3 || '/'`)
      .bind(courseId, version, slug),
  ]);
  const content = lessonContent(results);
  if (!content) return null;
  return {
    ...content,
    check: first<CheckRow>(results[4]!),
    accepted: acceptancesFor(slug, all<AcceptRow>(results[5]!)),
    sha: await inputSha(docIdsJson, content.row, content.quiz),
  };
}

export interface LessonSummary {
  slug: LessonSlug;
  title: string;
  state: LessonState['kind'];
  counts: VerificationCounts | null;
}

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
  sources: { id: string; title: string; ingest: SourceDoc['ingest'] }[];
  freshCounts: VerificationCounts;
  gate: GateResult;
  blockers: DescribedBlocker[];
}

async function reviewOf(db: D1Database, w: Working): Promise<CourseReview> {
  const [lessons, quiz, checks, accepted, docs] = await db.batch([
    db.prepare(`SELECT * FROM lesson WHERE course_id = ?1 AND version = ?2 ORDER BY position`).bind(w.courseId, w.version),
    db
      .prepare(`SELECT q.* FROM quiz_item q JOIN lesson l ON l.id = q.lesson_id WHERE l.course_id = ?1 AND l.version = ?2 ORDER BY q.lesson_id, q.position`)
      .bind(w.courseId, w.version),
    db
      .prepare(`SELECT k.* FROM lesson_check k JOIN lesson l ON l.id = k.lesson_id WHERE l.course_id = ?1 AND l.version = ?2`)
      .bind(w.courseId, w.version),
    db.prepare(`SELECT claim_id, claim_text, reason FROM accepted_claim WHERE course_id = ?1 AND version = ?2`).bind(w.courseId, w.version),
    db.prepare(`SELECT d.id, d.title, d.ingest FROM source_doc d JOIN json_each(?1) j ON j.value = d.id ORDER BY j.key`).bind(w.docIdsJson),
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
    sources: all<{ id: string; title: string; ingest: SourceDoc['ingest'] }>(docs!),
    freshCounts: summarize(fresh),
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
    counts: r.n_supported === null ? null : countsOf({ ...r, n_supported: r.n_supported }),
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

export async function lessonReport(db: D1Database, owner: string, slug: string, lesson: LessonSlug): Promise<LessonReport | null> {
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

export type CheckResult =
  | { kind: 'checked' }
  | { kind: 'judge-unavailable'; reason: Extract<LessonCheck, { kind: 'judge-unavailable' }>['reason']; message: string }
  | { kind: 'not-found' };

export async function checkDraftLesson(db: D1Database, judge: Judge, owner: string, slug: string, lesson: LessonSlug, now: number): Promise<CheckResult> {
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
    console.error('lesson check failed', e);
    return { kind: 'judge-unavailable', reason: 'offline', message: 'The judge could not be reached. Nothing was stored; check this lesson again in a minute.' };
  }
  if (outcome.kind === 'judge-unavailable') return { kind: 'judge-unavailable', reason: outcome.reason, message: outcome.message };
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

export type EditResult = { kind: 'ok' } | { kind: 'not-found' } | { kind: 'invalid'; message: string };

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
    const again = await working(db, owner, slug);
    if (again?.draft) return again;
    throw e;
  }
  return working(db, owner, slug);
}

const bumpRev = (w: Working) =>
  stmt(`UPDATE course_version SET rev = rev + 1 WHERE course_id = ?1 AND version = ?2 AND published_at IS NULL`, w.courseId, w.version);

export interface LessonContext {
  background: Background;
  outline: OutlineLesson;
  chunks: Chunk[];
  macros: Record<string, string>;
}

export async function draftLessonContext(db: D1Database, owner: string, slug: string, lesson: LessonSlug): Promise<LessonContext | null> {
  const w = await working(db, owner, slug);
  if (!w) return null;
  const content = lessonContent(await db.batch(lessonContentQueries(db, lessonRowId(w.courseId, w.version, lesson), w.docIdsJson)));
  if (!content) return null;
  const allowedCites: ChunkId[] = JSON.parse(content.row.allowed_cites_json);
  const allowed = new Set<string>(allowedCites);
  return {
    background: w.meta.targetBackground,
    outline: { slug: content.row.slug as LessonSlug, title: content.row.title, prerequisites: JSON.parse(content.row.prerequisites_json), allowedCites },
    chunks: [...content.passages.values()].map((p) => p.chunk).filter((c) => allowed.has(c.id)),
    macros: content.macros,
  };
}

/** Replaces the blocks and quiz of one lesson. Other lessons keep their content and their check rows, so only this lesson turns stale. */
export async function replaceDraftLesson(
  db: D1Database,
  owner: string,
  slug: string,
  lesson: LessonSlug,
  content: { blocks: Block[]; quiz: QuizItem[] },
  now: number,
): Promise<EditResult> {
  const current = await working(db, owner, slug);
  const row = current && (await db.prepare(`SELECT * FROM lesson WHERE id = ?1`).bind(lessonRowId(current.courseId, current.version, lesson)).first<LessonRow>());
  if (!row) return { kind: 'not-found' };

  const next = Lesson.safeParse({ ...toLesson(row, []), ...content });
  if (!next.success) {
    return { kind: 'invalid', message: next.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
  }
  const allowed = new Set<string>(next.data.allowedCites);
  const outside = [...next.data.blocks.flatMap((b) => b.cites), ...next.data.quiz.flatMap((q) => q.cites)].find((c) => !allowed.has(c));
  if (outside) return { kind: 'invalid', message: `Chunk ${outside} is outside this lesson's allowed set.` };

  const w = await ensureDraft(db, owner, slug);
  if (!w) return { kind: 'not-found' };
  const id = lessonRowId(w.courseId, w.version, lesson);
  const quizRows = JSON.stringify(
    next.data.quiz.map((q, position) => ({
      id: q.id, position, stem: q.stem, options: q.options, correct: q.correct, explanation: q.explanation, cites: q.cites,
    })),
  );
  const [updated] = await runStatements(db, [
    stmt(`UPDATE lesson SET blocks_json = ?2 WHERE id = ?1`, id, JSON.stringify(next.data.blocks)),
    stmt(`DELETE FROM quiz_item WHERE lesson_id = ?1`, id),
    stmt(
      `INSERT INTO quiz_item (id, lesson_id, position, stem, options_json, correct, explanation, cites_json)
       SELECT ?1 || '#' || json_extract(value, '$.id'), ?1, json_extract(value, '$.position'), json_extract(value, '$.stem'),
              json_extract(value, '$.options'), json_extract(value, '$.correct'), json_extract(value, '$.explanation'),
              json_extract(value, '$.cites')
         FROM json_each(?2)`,
      id, quizRows,
    ),
    stmt(`UPDATE course SET updated_at = ?2 WHERE id = ?1`, w.courseId, now),
    bumpRev(w),
  ]);
  return updated!.meta.changes > 0 ? { kind: 'ok' } : { kind: 'not-found' };
}

const BLOCK_FIELD = { prose: 'md', equation: 'latex', code: 'code' } as const;

export async function editBlock(db: D1Database, owner: string, slug: string, lesson: LessonSlug, blockId: string, text: string): Promise<EditResult> {
  const value = text.replaceAll('\r\n', '\n').trim();
  if (value === '') return { kind: 'invalid', message: 'A block cannot be empty.' };
  const w = await ensureDraft(db, owner, slug);
  if (!w) return { kind: 'not-found' };
  const id = lessonRowId(w.courseId, w.version, lesson);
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

export async function setYoutube(db: D1Database, owner: string, slug: string, lesson: LessonSlug, url: string): Promise<EditResult> {
  const id = url.trim() === '' ? null : youtubeId(url);
  if (id === null && url.trim() !== '') {
    return { kind: 'invalid', message: 'Paste a YouTube link: youtu.be/…, youtube.com/watch?v=…, /embed/…, or /shorts/….' };
  }
  const w = await ensureDraft(db, owner, slug);
  if (!w) return { kind: 'not-found' };
  const row = lessonRowId(w.courseId, w.version, lesson);
  const [res] = await runStatements(db, [stmt(`UPDATE lesson SET youtube_id = ?2 WHERE id = ?1`, row, id), bumpRev(w)]);
  return res!.meta.changes > 0 ? { kind: 'ok' } : { kind: 'not-found' };
}

export async function acceptClaim(db: D1Database, owner: string, slug: string, lesson: LessonSlug, claim: string, reason: string, now: number): Promise<EditResult> {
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
      w.courseId, w.version, qualifiedClaimId(lesson, claim as ClaimId), why, now, text,
    ),
    bumpRev(w),
  ]);
  return { kind: 'ok' };
}

export type PublishResult =
  | { kind: 'published'; version: number }
  | { kind: 'blocked'; blockers: readonly DescribedBlocker[] }
  | { kind: 'changed' }
  | { kind: 'nothing-to-publish' }
  | { kind: 'not-found' };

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
  const [cas] = await runStatements(db, [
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
  ]);
  return cas!.meta.changes > 0 ? { kind: 'published', version: w.version } : { kind: 'changed' };
}

/** A guard is written against the first placeholder number that is still free, so it never collides with the statement it joins. */
export type Guard = (firstFree: number) => Stmt;

function andGuard(base: Stmt, guard: Guard): Stmt {
  const g = guard(base.params.length + 1);
  return stmt(`${base.sql} AND (${g.sql})`, ...base.params, ...g.params);
}

export async function reopenLesson(
  db: D1Database,
  owner: string,
  courseSlug: string,
  lessonSlug: string,
  also: (draftLessonId: string) => { guard: Guard; statements: Stmt[] },
): Promise<{ kind: 'reopened'; draftVersion: number } | { kind: 'lesson-missing' } | { kind: 'not-found' }> {
  const current = await working(db, owner, courseSlug);
  if (!current) return { kind: 'not-found' };
  const exists = await db.prepare(`SELECT 1 FROM lesson WHERE id = ?1`).bind(lessonRowId(current.courseId as never, current.version, lessonSlug as never)).first();
  if (!exists) return { kind: 'lesson-missing' };

  const w = await ensureDraft(db, owner, courseSlug);
  if (!w) return { kind: 'not-found' };
  const id = lessonRowId(w.courseId as never, w.version, lessonSlug as never);
  const { guard, statements } = also(id);
  await runStatements(db, [
    andGuard(stmt(`DELETE FROM lesson_check WHERE lesson_id = ?1`, id), guard),
    andGuard(bumpRev(w), guard),
    ...statements,
  ]);
  return { kind: 'reopened', draftVersion: w.version };
}
