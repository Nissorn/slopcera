import { z } from 'zod';
import { createAiClient, createJudge } from '~/ai';
import { agentLesson } from '~/agent/lesson';
import { Block, BlockId, CourseSlug, LessonRef, LessonSlug, OptionId, QuizItem, QuizItemId, type Millis, type UserId } from '~/domain';
import type { AppEnv } from '~/env';
import {
  addPersonalItem,
  attemptFeedback,
  checkDraftLesson,
  courseReview,
  currentLesson,
  ensureEnrolled,
  importDraft,
  learnerCourses,
  listCourses,
  publishedCourse,
  publishedLesson,
  recordProgress,
  replaceDraftLesson,
  searchChunks,
} from '~/store';
import { parseDraftCourse, type SchemaError } from '~/verify';
import { type ToolDef, type ToolOutcome, done, publicTool, refuse, tokenTool } from './tool';

const READ_ONLY = { readOnlyHint: true } as const;

const courseUrl = (origin: string, slug: string) => `${origin}/courses/${slug}/`;
const reviewUrl = (origin: string, slug: string) => `${origin}/create/${slug}/`;
const noCourse = (course: string) => refuse(`No published course "${course}". Use list_courses to see the courses.`);
const noLesson = (course: string, lesson: string) => refuse(`No lesson "${lesson}" in the published course "${course}". Use get_course to see its lessons.`);
const errorLines = (errors: readonly SchemaError[]) => errors.map((e) => `${e.path || '(root)'}: ${e.message}`).join('\n');

const listCoursesTool = publicTool({
  name: 'list_courses',
  description: 'List the published courses, each with its slop-check counts. Narrow it with a search phrase, a tag, or verified (no contradicted sentence).',
  input: {
    query: z.string().max(120).optional(),
    tag: z.string().max(40).optional(),
    verified: z.boolean().optional(),
  },
  annotations: READ_ONLY,
  async run({ query, tag, verified }, { app, origin }) {
    const courses = await listCourses(app.db, { q: query?.trim() ?? '', tag, verified: verified ?? false });
    return done({ courses: courses.map((c) => ({ ...c, url: courseUrl(origin, c.slug) })) });
  },
});

const getCourse = publicTool({
  name: 'get_course',
  description: 'Read a published course: summary, sources, slop-check counts, and its lessons in order with their prerequisites.',
  input: { course: CourseSlug },
  annotations: READ_ONLY,
  async run({ course }, { app, origin }) {
    const found = await publishedCourse(app.db, course);
    return found ? done({ ...found, url: courseUrl(origin, course) }) : noCourse(course);
  },
});

const getLesson = publicTool({
  name: 'get_lesson',
  description:
    'Read one lesson. Every sentence and equation carries its slop-check status and the chunks that back it; passages holds those chunks. Quiz items come without answers, so the learner can still answer them.',
  input: { course: CourseSlug, lesson: LessonSlug },
  annotations: READ_ONLY,
  async run({ course, lesson }, { app, origin }) {
    const reader = await publishedLesson(app.db, course, lesson);
    return reader ? done({ ...agentLesson(reader, { answers: false }), url: `${courseUrl(origin, course)}${lesson}/` }) : noLesson(course, lesson);
  },
});

const searchChunksTool = publicTool({
  name: 'search_chunks',
  description:
    "Search the verified source passages of a course. Ask in your own words; the best matches come first. When you use a passage, cite it exactly as its `citation` field reads, for example 'Primer, p. 3 [abcdef12-p3-c0]'.",
  input: {
    course: CourseSlug,
    query: z.string().min(1).max(300),
    limit: z.int().min(1).max(10).default(5),
  },
  annotations: READ_ONLY,
  async run({ course, query, limit }, { app }) {
    const found = await searchChunks(app.db, course, query, limit);
    switch (found.kind) {
      case 'no_such_course':
        return noCourse(course);
      case 'no_terms':
        return refuse('Give at least one word to search for.');
      case 'hits':
        return done({ course, query, passages: found.hits });
    }
  },
});

const getVerification = publicTool({
  name: 'get_verification',
  description:
    'Read slop-check results. With only a course: the verification counts for the course and for each lesson. With a lesson too: the status of every sentence, equation, and quiz item in it.',
  input: { course: CourseSlug, lesson: LessonSlug.optional() },
  annotations: READ_ONLY,
  async run({ course, lesson }, { app }) {
    if (!lesson) {
      const found = await publishedCourse(app.db, course);
      return found
        ? done({ course, version: found.version, counts: found.counts, lessons: found.lessons.map((l) => ({ slug: l.slug, title: l.title, counts: l.counts })) })
        : noCourse(course);
    }
    const reader = await publishedLesson(app.db, course, lesson);
    if (!reader) return noLesson(course, lesson);
    const view = agentLesson(reader, { answers: false });
    return done({
      course,
      lesson,
      counts: view.counts,
      sentences: view.blocks.flatMap((b) => (b.kind === 'prose' ? b.sentences.map((s) => ({ block: b.id, claimId: s.claimId, text: s.text, status: s.status, reason: s.reason })) : [])),
      equations: view.blocks.flatMap((b) => (b.kind === 'equation' ? [{ block: b.id, latex: b.latex, status: b.status, matched: b.matched, reason: b.acceptedReason }] : [])),
      quiz: view.quiz.map((q) => ({ id: q.id, solverAgrees: q.solverAgrees })),
    });
  },
});

const getMyProgress = tokenTool({
  name: 'get_my_progress',
  description: "Read the signed-in learner's enrolled courses: lessons done, quiz totals, pace, and where to resume. Never enrolls anyone.",
  input: { course: CourseSlug.optional() },
  annotations: READ_ONLY,
  async run({ course }, { app, user, now }) {
    return done({ courses: await learnerCourses(app.db, user.id, now, course) });
  },
});

type Enrolled = 'now' | 'already';
type Recorded = { kind: 'ok'; enrolled: Enrolled } | { kind: 'not_found' };

/** A learner write through MCP enrolls on first use, so the activity shows on the dashboard. Enrolling happens only once the write is known to target a real lesson and question. */
async function recordEnrolling(app: AppEnv, user: UserId, now: Millis, write: Parameters<typeof recordProgress>[2]): Promise<Recorded> {
  const first = await recordProgress(app.db, user, write, now, 'mcp');
  if (first === 'ok') return { kind: 'ok', enrolled: 'already' };
  if (first === 'not_found') return { kind: 'not_found' };
  const course = write.lesson.slice(0, write.lesson.indexOf('/'));
  if ((await ensureEnrolled(app.db, user, CourseSlug.parse(course), now)) === 'no_such_course') return { kind: 'not_found' };
  return (await recordProgress(app.db, user, write, now, 'mcp')) === 'ok' ? { kind: 'ok', enrolled: 'now' } : { kind: 'not_found' };
}

const recordLessonComplete = tokenTool({
  name: 'record_lesson_complete',
  description: 'Mark a lesson complete for the learner. Repeating it changes nothing. Enrolls the learner at 3 lessons a week if they are not enrolled yet.',
  input: { course: CourseSlug, lesson: LessonSlug },
  annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false },
  async run({ course, lesson }, { app, user, now }) {
    const ref = await currentLesson(app.db, course, lesson);
    if (!ref) return noLesson(course, lesson);
    const recorded = await recordEnrolling(app, user.id, now, { lesson: ref, event: { kind: 'complete' } });
    return recorded.kind === 'ok' ? done({ course, lesson, complete: true, enrolled: recorded.enrolled }) : noLesson(course, lesson);
  },
});

const recordQuizAttempt = tokenTool({
  name: 'record_quiz_attempt',
  description:
    "Record the learner's answer to a quiz question and get feedback: whether it was right, the correct option, the explanation, and a likely misconception behind a wrong answer. Send the same attempt_id when you retry a call, so the attempt counts once; without one a new id is made and returned. Enrolls the learner at 3 lessons a week if they are not enrolled yet.",
  input: {
    course: CourseSlug,
    lesson: LessonSlug,
    question: QuizItemId,
    chosen: OptionId,
    attempt_id: z.uuid().optional(),
  },
  annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false },
  async run({ course, lesson, question, chosen, attempt_id }, { app, user, now }) {
    const ref = await currentLesson(app.db, course, lesson);
    if (!ref) return noLesson(course, lesson);
    const attemptId = attempt_id ?? crypto.randomUUID();
    const recorded = await recordEnrolling(app, user.id, now, { lesson: ref, event: { kind: 'attempt', attemptId, item: question, chosen } });
    if (recorded.kind === 'not_found') return refuse(`No quiz question "${question}" in lesson "${lesson}". Use get_lesson to see its questions.`);
    const feedback = await attemptFeedback(app.db, user.id, attemptId);
    if (!feedback) return refuse('The attempt could not be read back. Try again with the same attempt_id.');
    return done({
      attempt_id: attemptId,
      correct: feedback.correct,
      chosen: feedback.chosen,
      answer: feedback.answer,
      explanation: feedback.explanation,
      likelyMisconception: feedback.likelyMisconception,
      enrolled: recorded.enrolled,
    });
  },
});

const addNote = tokenTool({
  name: 'add_note',
  description:
    "Add a note to the learner's own copy of a lesson, anchored to a block (the first block if you omit it). kind 'addition' marks it as written by an AI agent. The shared course never changes.",
  input: {
    course: CourseSlug,
    lesson: LessonSlug,
    block: BlockId.optional(),
    md: z.string().min(1).max(4000),
    kind: z.enum(['note', 'addition']).default('note'),
  },
  annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false },
  async run({ course, lesson, block, md, kind }, { app, user, now }) {
    const ref = await currentLesson(app.db, course, lesson);
    if (!ref) return noLesson(course, lesson);
    const anchor = block ?? (await publishedLesson(app.db, course, lesson))?.lesson.blocks[0]?.id;
    if (!anchor) return noLesson(course, lesson);
    const lessonRef = LessonRef.parse(ref);
    const saved = await addPersonalItem(app.db, user.id, kind === 'addition' ? { kind: 'agent_addition', lesson: lessonRef, block: anchor, md } : { kind: 'note', lesson: lessonRef, block: anchor, md }, now, 'mcp');
    return saved.kind === 'ok'
      ? done({ id: saved.item.id, kind: saved.item.kind, course, lesson, block: anchor })
      : refuse(`Lesson "${lesson}" has no block "${anchor}". Use get_lesson to see its block ids.`);
  },
});

const invalid = (errors: SchemaError[]): ToolOutcome => refuse(`The course was not saved.\n${errorLines(errors)}`, { errors });

const createDraftCourse = tokenTool({
  name: 'create_draft_course',
  description: (origin) =>
    `Create or replace a draft course of your own. The course object must follow the JSON Schema at ${origin}/schema/course.v1.json. A draft is private until its creator publishes it in the web UI; this tool cannot publish.`,
  input: { course: z.record(z.string(), z.unknown()) },
  annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: true },
  async run({ course }, { app, user, origin }) {
    const parsed = parseDraftCourse(course);
    if (!parsed.ok) return invalid(parsed.errors);
    const result = await importDraft(app.db, user.id, parsed.course, 'mcp');
    if (result.kind === 'conflict') return invalid(result.errors);
    return done({ slug: result.slug, result: result.kind, lessons: parsed.course.lessons.map((l) => l.slug), review: reviewUrl(origin, result.slug) });
  },
});

const updateDraftLesson = tokenTool({
  name: 'update_draft_lesson',
  description:
    'Replace the blocks and quiz of one lesson in a draft of yours. The lesson then needs run_slop_check again. Editing a published course starts a new draft and leaves the published version as it is.',
  input: { course: CourseSlug, lesson: LessonSlug, blocks: z.array(Block).min(1), quiz: z.array(QuizItem).default([]) },
  annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: true },
  async run({ course, lesson, blocks, quiz }, { app, user, now, origin }) {
    const result = await replaceDraftLesson(app.db, user.id, course, lesson, { blocks, quiz }, now);
    switch (result.kind) {
      case 'not-found':
        return refuse(`You have no lesson "${lesson}" in a course "${course}".`);
      case 'invalid':
        return refuse(`The lesson was not saved. ${result.message}`);
      case 'ok': {
        const state = (await courseReview(app.db, user.id, course))?.lessons.find((l) => l.slug === lesson)?.state;
        return done({ course, lesson, state, review: reviewUrl(origin, course) });
      }
    }
  },
});

const runSlopCheck = tokenTool({
  name: 'run_slop_check',
  description:
    'Run the slop check on one lesson of a draft of yours. It judges every sentence, equation, and quiz item against the cited chunks. Call it once per lesson, then read the gate: it is open when no lesson has a blocker. Publishing happens only in the web UI.',
  input: { course: CourseSlug, lesson: LessonSlug },
  annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false },
  async run({ course, lesson }, { app, user, now, origin }) {
    const result = await checkDraftLesson(app.db, createJudge(createAiClient(app)), user.id, course, lesson, now);
    if (result.kind === 'not-found') return refuse(`You have no lesson "${lesson}" in a course "${course}".`);
    if (result.kind === 'judge-unavailable') return refuse(result.message);
    const review = await courseReview(app.db, user.id, course);
    if (!review) return refuse(`You have no course "${course}".`);
    const checked = review.lessons.find((l) => l.slug === lesson);
    return done({
      course,
      lesson: { slug: lesson, state: checked?.state, counts: checked?.counts ?? null },
      gate: { open: review.gate.open, blockers: review.blockers },
      remaining: review.lessons.filter((l) => l.state !== 'fresh').map((l) => ({ slug: l.slug, state: l.state })),
      publishing: `Publishing happens only in the web UI: ${reviewUrl(origin, course)}`,
    });
  },
});

export const TOOLS: readonly ToolDef[] = [
  listCoursesTool,
  getCourse,
  getLesson,
  searchChunksTool,
  getVerification,
  getMyProgress,
  recordLessonComplete,
  recordQuizAttempt,
  addNote,
  createDraftCourse,
  updateDraftLesson,
  runSlopCheck,
];
