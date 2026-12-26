import type { WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { type AiClient, type IngestInput, type Outline, createGenerator, createIngestor, createJudge } from '~/ai';
import type { Block, CompileInput, CompileStep, DocHash, LessonSlug, Provenance, QuizItem, SourceDoc } from '~/domain';
import type { AppEnv } from '~/env';
import {
  type CompileJob,
  attachCompileCourse,
  checkDraftLesson,
  draftLessonContext,
  finishCompileJob,
  importDraft,
  putSourceDoc,
  readChunks,
  readMacros,
  readSourceDocs,
  replaceDraftLesson,
  setCompileStep,
  storedSourceBySha,
} from '~/store';
import { parseDraftCourse } from '~/verify';
import { meteredJudge } from '~/verify/metered-judge';
import { type Attempt, STEP_RETRIES, modelStep } from './model-step';

export interface RunContext {
  step: WorkflowStep;
  app: AppEnv;
  ai: AiClient;
}

type CourseJob = Extract<CompileJob, { kind: 'course' }>;
type LessonJob = Extract<CompileJob, { kind: 'lesson' }>;

const progress = (ctx: RunContext, job: CompileJob, step: CompileStep) => () => setCompileStep(ctx.app.db, job.id, step, Date.now());
const modelCtx = (ctx: RunContext, job: CompileJob, step: CompileStep) => ({
  step: ctx.step,
  db: ctx.app.db,
  jobId: job.id,
  ai: ctx.ai,
  beforeAttempt: progress(ctx, job, step),
});

const SLUG_MAX = 80;

export function courseSlug(title: string, jobId: string): string {
  const suffix = jobId.replace(/[^a-z0-9]/gi, '').slice(0, 6).toLowerCase();
  const base = title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, SLUG_MAX - suffix.length - 1)
    .replace(/^-+|-+$/g, '');
  return `${base || 'course'}-${suffix}`;
}

async function pagesOf(app: AppEnv, jobId: string, sha256: string): Promise<IngestInput['pages']> {
  const obj = await app.bucket.get(`pages/${jobId}/${sha256}.json`);
  if (!obj) throw new NonRetryableError(`The page text of ${sha256.slice(0, 8)} is missing, so this compile cannot continue.`);
  return obj.json();
}

const pageCount = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

/** Everything of a doc that a course can show or a model can read, apart from the fields the first writer names. */
const sourceText = (doc: SourceDoc) =>
  JSON.stringify([doc.pageCount, Object.entries(doc.macros).sort(), doc.chunks.map((c) => [c.id, c.page, c.ordinal, c.kind, c.md, c.flags])]);

async function readSource(ctx: RunContext, job: CourseJob, source: CompileInput['sources'][number], index: number): Promise<DocHash> {
  const sha8 = source.sha256.slice(0, 8);
  const total = job.input.sources.length;
  const input = async (): Promise<IngestInput> => ({ ...source, pages: await pagesOf(ctx.app, job.id, source.sha256) });
  const plainTextOf = async () => createIngestor(ctx.ai, ctx.app.bucket).plainText(await input());
  const refusal = (reason: string) => new NonRetryableError(`"${source.title}" ${reason}, so this compile does not use it. Use a different copy of the PDF.`);

  /** The stored doc for these bytes, or null when there is none. Throws when this compile may not build on the one there is. */
  const reusableStoredDoc = async (): Promise<DocHash | null> => {
    const found = await storedSourceBySha(ctx.app.db, source.sha256, job.owner);
    if (found.kind === 'none') return null;
    if (found.kind === 'own') return found.id;
    if (found.kind === 'slopsera') {
      // Another creator's browser said how many pages to read, so a shorter count would leave the rest of the PDF out.
      if (found.pageCount === source.pageCount) return found.id;
      throw refusal(`is already stored as ${pageCount(found.pageCount)} read by Slopsera, but your browser sent ${pageCount(source.pageCount)}`);
    }
    // Text that equals what this browser read carries nothing this creator did not supply.
    const [stored] = await readSourceDocs(ctx.app.db, [found.id]);
    if (sourceText(stored!) === sourceText(await plainTextOf())) return found.id;
    throw refusal('is already stored with text that another creator supplied, and it is not the text your browser read');
  };
  const stored = await ctx.step.do(`read:${sha8}`, STEP_RETRIES, async () => {
    await setCompileStep(ctx.app.db, job.id, { phase: 'read', done: index, total }, Date.now());
    return reusableStoredDoc();
  });
  if (stored) return stored;

  // Another write can store this PDF between the read step and this one, so the stored doc is checked again.
  const storeThenRecheck = async (doc: SourceDoc, provenance: Provenance) => {
    await putSourceDoc(ctx.app.db, doc, { provenance, suppliedBy: job.owner });
    await reusableStoredDoc();
    return doc.id;
  };

  const plain = () =>
    // The browser extracted this text, so Slopsera has not read the file.
    ctx.step.do(`plain:${sha8}`, STEP_RETRIES, async () => storeThenRecheck(await plainTextOf(), 'creator'));
  const ocr = await modelStep<DocHash | null>(modelCtx(ctx, job, { phase: 'read', done: index, total }), `ocr:${sha8}`, async (ai) => {
    const out = await createIngestor(ai, ctx.app.bucket).ocr(await input());
    if (out.kind === 'rate-limited') return { kind: 'ok', value: null };
    if (out.kind !== 'ok') return out;
    return { kind: 'ok', value: await storeThenRecheck(out.value, 'slopsera') };
  }).catch((e) => {
    console.warn(`ocr:${sha8} failed, using the browser text`, e);
    return null;
  });
  return ocr ?? plain();
}

async function checkStep(ctx: RunContext, job: CompileJob, slug: string, lesson: LessonSlug, step: CompileStep) {
  const meter = meteredJudge(ctx.app, job.owner);
  return modelStep({ ...modelCtx(ctx, job, step), ai: meter.ai }, `check:${lesson}`, async (ai): Promise<Attempt<{ checked: boolean }>> => {
    const result = await checkDraftLesson(ctx.app.db, createJudge(ai), job.owner, slug, lesson, Date.now());
    if (result.kind === 'not-found') throw new NonRetryableError(`check:${lesson}: the lesson is not in the draft ${slug}.`);
    if (result.kind === 'checked') return { kind: 'ok', value: { checked: true } };
    if (result.reason === 'rate-limited') return { kind: 'rate-limited', note: meter.refusal() };
    console.warn(`check:${lesson} left unchecked: ${result.message}`);
    return { kind: 'ok', value: { checked: false } };
  });
}

const ready = (ctx: RunContext, job: CompileJob) => ctx.step.do('ready', STEP_RETRIES, () => finishCompileJob(ctx.app.db, job.id, Date.now()));

export async function runCourse(ctx: RunContext, job: CourseJob): Promise<void> {
  const { db } = ctx.app;
  const { input } = job;
  const docIds: DocHash[] = [];
  for (const [i, source] of input.sources.entries()) docIds.push(await readSource(ctx, job, source, i));
  const docs = () => readSourceDocs(db, docIds);

  const outline = await modelStep<Outline>(modelCtx(ctx, job, { phase: 'outline' }), 'outline', async (ai) =>
    createGenerator(ai).outline({ sources: await docs(), background: input.background, prerequisitesNote: input.prerequisitesNote, nonce: job.id }),
  );
  const total = outline.lessons.length;

  const blocks: Block[][] = [];
  for (const [i, lesson] of outline.lessons.entries()) {
    blocks.push(
      await modelStep<Block[]>(modelCtx(ctx, job, { phase: 'lessons', done: i, total }), `lesson:${lesson.slug}`, async (ai) =>
        createGenerator(ai).lesson({
          outline: lesson,
          allowedChunks: await readChunks(db, lesson.allowedCites),
          macros: await readMacros(db, docIds),
          background: input.background,
          nonce: job.id,
        }),
      ),
    );
  }

  const quizzes: QuizItem[][] = [];
  for (const [i, lesson] of outline.lessons.entries()) {
    quizzes.push(
      await modelStep<QuizItem[]>(modelCtx(ctx, job, { phase: 'quizzes', done: i, total }), `quiz:${lesson.slug}`, async (ai) =>
        createGenerator(ai).quiz({
          lesson: { ...lesson, youtubeId: null, blocks: blocks[i]! },
          citedChunks: await readChunks(db, lesson.allowedCites),
          nonce: job.id,
        }),
      ),
    );
  }

  const slug = await ctx.step.do('draft', STEP_RETRIES, async () => {
    await setCompileStep(db, job.id, { phase: 'check', done: 0, total }, Date.now());
    const parsed = parseDraftCourse({
      meta: {
        slug: courseSlug(outline.title, job.id),
        title: outline.title,
        summary: outline.summary,
        tags: outline.tags,
        targetBackground: input.background,
        prerequisitesNote: input.prerequisitesNote,
      },
      sources: await docs(),
      lessons: outline.lessons.map((l, i) => ({ ...l, youtubeId: null, blocks: blocks[i], quiz: quizzes[i] })),
    });
    if (!parsed.ok) throw new NonRetryableError(`draft: the compiled course is not a valid draft: ${parsed.errors.slice(0, 3).map((e) => `${e.path}: ${e.message}`).join('; ')}`);
    const written = await importDraft(db, job.owner, parsed.course, 'pdf');
    if (written.kind === 'conflict') throw new NonRetryableError(`draft: ${written.errors.slice(0, 3).map((e) => e.message).join('; ')}`);
    await attachCompileCourse(db, job.id, written.slug, Date.now());
    return written.slug;
  });

  for (const [i, lesson] of outline.lessons.entries()) {
    await checkStep(ctx, job, slug, lesson.slug, { phase: 'check', done: i, total });
  }
  await ready(ctx, job);
}

export async function runLesson(ctx: RunContext, job: LessonJob): Promise<void> {
  const { db } = ctx.app;
  const slug = job.courseId;
  if (!slug) throw new NonRetryableError('This recompile has no course.');
  const lesson = job.lessonSlug;
  const context = async () => {
    const found = await draftLessonContext(db, job.owner, slug, lesson);
    if (!found) throw new NonRetryableError(`The lesson ${lesson} is no longer in the draft ${slug}.`);
    return found;
  };

  const blocks = await modelStep<Block[]>(modelCtx(ctx, job, { phase: 'lessons', done: 0, total: 1 }), `lesson:${lesson}`, async (ai) => {
    const c = await context();
    return createGenerator(ai).lesson({ outline: c.outline, allowedChunks: c.chunks, macros: c.macros, background: c.background, nonce: job.id });
  });
  const quiz = await modelStep<QuizItem[]>(modelCtx(ctx, job, { phase: 'quizzes', done: 0, total: 1 }), `quiz:${lesson}`, async (ai) => {
    const c = await context();
    return createGenerator(ai).quiz({ lesson: { ...c.outline, youtubeId: null, blocks }, citedChunks: c.chunks, nonce: job.id });
  });

  await ctx.step.do('replace', STEP_RETRIES, async () => {
    await setCompileStep(db, job.id, { phase: 'check', done: 0, total: 1 }, Date.now());
    const result = await replaceDraftLesson(db, job.owner, slug, lesson, { blocks, quiz }, Date.now());
    if (result.kind === 'not-found') throw new NonRetryableError(`replace: the lesson ${lesson} is no longer in the draft ${slug}.`);
    if (result.kind === 'invalid') throw new NonRetryableError(`replace: ${result.message}`);
  });
  await checkStep(ctx, job, slug, lesson, { phase: 'check', done: 0, total: 1 });
  await ready(ctx, job);
}
