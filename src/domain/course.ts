import { z } from 'zod';
import {
  Background,
  BlockId,
  ChunkId,
  CourseSlug,
  DocHash,
  LessonSlug,
  OptionId,
  QuizItemId,
  chunkDoc,
  chunkId,
} from './ids';
import { splitSentences } from './sentences';
import { CourseVerificationInput } from './verification';

/**
 * Division of labour between Zod and the slop check (ticket #4):
 *
 * - Zod owns STRUCTURE: shapes, ID formats, uniqueness, and references that a reader
 *   needs in order to navigate at all (block anchors, prerequisite slugs, chunk -> doc).
 *   A value of type DraftCourse can be rendered without crashing.
 * - The slop check owns TRUTH: citations inside the allowed set, KaTeX parses, quoted
 *   equations match, quiz semantics (distinct options, misconception only on wrong options),
 *   judge labels. It reports every failure with a path instead of stopping at the first,
 *   so those rules must NOT be Zod refinements, or import would reject what the
 *   report is supposed to show.
 */

// ---------- Source documents and chunks ----------

export const ChunkKind = z.enum(['text', 'equation', 'table', 'code', 'caption']);
export type ChunkKind = z.infer<typeof ChunkKind>;

/** Pre-scan tags from the creator's browser (ticket #5). */
export const ChunkFlag = z.enum(['hidden-text', 'injection-pattern', 'scanned-page', 'plain-text-fallback']);

export const Chunk = z.object({
  id: ChunkId,
  page: z.number().int().positive(),
  ordinal: z.number().int().nonnegative(),
  kind: ChunkKind,
  /** Markdown with LaTeX. Never rendered on the server for math. */
  md: z.string().min(1),
  flags: z.array(ChunkFlag).default([]),
});
export type Chunk = z.infer<typeof Chunk>;

export const SourceDoc = z
  .object({
    id: DocHash,
    title: z.string().min(1),
    url: z.url().nullable(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    pageCount: z.number().int().positive(),
    license: z.string().min(1),
    /** KaTeX macros collected at ingest, e.g. { "\\R": "\\mathbb{R}" }. */
    macros: z.record(z.string().startsWith('\\'), z.string()).default({}),
    ingest: z.enum(['gemini', 'plain-text', 'hand-written']),
    chunks: z.array(Chunk).min(1),
  })
  .superRefine((doc, ctx) => {
    if (doc.id !== doc.sha256.slice(0, 8)) {
      ctx.addIssue({ code: 'custom', path: ['id'], message: 'id must be the first 8 hex chars of sha256' });
    }
    const seen = new Set<string>();
    doc.chunks.forEach((chunk, i) => {
      const at = (key: string) => ['chunks', i, key];
      if (chunkDoc(chunk.id) !== doc.id) {
        ctx.addIssue({ code: 'custom', path: at('id'), message: `chunk id does not start with doc id ${doc.id}` });
      }
      if (chunk.id !== chunkId(doc.id, chunk.page, chunk.ordinal)) {
        ctx.addIssue({ code: 'custom', path: at('id'), message: 'chunk id must be docHash-p{page}-c{ordinal}' });
      }
      if (chunk.page > doc.pageCount) {
        ctx.addIssue({ code: 'custom', path: at('page'), message: `page ${chunk.page} is beyond pageCount ${doc.pageCount}` });
      }
      if (seen.has(chunk.id)) ctx.addIssue({ code: 'custom', path: at('id'), message: `duplicate chunk id ${chunk.id}` });
      seen.add(chunk.id);
    });
  });
export type SourceDoc = z.infer<typeof SourceDoc>;

// ---------- Lesson content ----------

const blockBase = { id: BlockId, cites: z.array(ChunkId) };

export const Block = z.discriminatedUnion('kind', [
  z.object({
    ...blockBase,
    kind: z.literal('prose'),
    /** Inline Markdown plus `$...$` math. Paragraph breaks allowed; no headings, lists of blocks, or HTML. */
    md: z.string().min(1),
  }),
  z.object({
    ...blockBase,
    kind: z.literal('equation'),
    latex: z.string().min(1),
    origin: z.enum(['quoted', 'derived']),
  }),
  z.object({
    ...blockBase,
    kind: z.literal('code'),
    lang: z.string().min(1),
    code: z.string().min(1),
  }),
]);
export type Block = z.infer<typeof Block>;
export type ProseBlock = Extract<Block, { kind: 'prose' }>;

export const QuizOption = z.object({
  id: OptionId,
  text: z.string().min(1),
  /**
   * Written at compile time. `block` is the lesson block the "Likely misconception"
   * link scrolls to. Structural rule only: if present, `block` exists in this lesson
   * (checked in Lesson's refinement). Whether it is null exactly on the correct option
   * is a slop check rule.
   */
  misconception: z.object({ note: z.string().min(1), block: BlockId }).nullable(),
});
export type QuizOption = z.infer<typeof QuizOption>;

export const QuizItem = z.object({
  id: QuizItemId,
  stem: z.string().min(1),
  /** Exactly four, in A..D order. A tuple, so "three options" is a parse error, not a report row. */
  options: z.tuple([QuizOption, QuizOption, QuizOption, QuizOption]),
  correct: OptionId,
  explanation: z.string().min(1),
  cites: z.array(ChunkId),
});
export type QuizItem = z.infer<typeof QuizItem>;

export const Lesson = z
  .object({
    slug: LessonSlug,
    title: z.string().min(1),
    youtubeId: z.string().regex(/^[\w-]{11}$/).nullable().default(null),
    /** Must name EARLIER lessons. Ordering by position makes a cycle unrepresentable. */
    prerequisites: z.array(LessonSlug).default([]),
    /** Chunk IDs the outline allowed this lesson to cite. The slop check enforces it. */
    allowedCites: z.array(ChunkId),
    blocks: z.array(Block).min(1),
    quiz: z.array(QuizItem).default([]),
  })
  .superRefine((lesson, ctx) => {
    const blockIds = new Set<string>();
    lesson.blocks.forEach((b, i) => {
      if (blockIds.has(b.id)) ctx.addIssue({ code: 'custom', path: ['blocks', i, 'id'], message: `duplicate block id ${b.id}` });
      blockIds.add(b.id);
    });
    const quizIds = new Set<string>();
    lesson.quiz.forEach((q, qi) => {
      if (quizIds.has(q.id)) ctx.addIssue({ code: 'custom', path: ['quiz', qi, 'id'], message: `duplicate quiz id ${q.id}` });
      quizIds.add(q.id);
      q.options.forEach((o, oi) => {
        if (o.id !== 'ABCD'[oi]) {
          ctx.addIssue({ code: 'custom', path: ['quiz', qi, 'options', oi, 'id'], message: `option ${oi} must be ${'ABCD'[oi]}` });
        }
        if (o.misconception && !blockIds.has(o.misconception.block)) {
          ctx.addIssue({
            code: 'custom',
            path: ['quiz', qi, 'options', oi, 'misconception', 'block'],
            message: `block ${o.misconception.block} does not exist in this lesson`,
          });
        }
      });
    });
  });
export type Lesson = z.infer<typeof Lesson>;

// ---------- Course ----------

export const CourseMeta = z.object({
  slug: CourseSlug,
  title: z.string().min(1).max(140),
  summary: z.string().min(1).max(600),
  tags: z.array(z.string().regex(/^[a-z0-9-]+$/)).min(1).max(8),
  targetBackground: Background,
  prerequisitesNote: z.string().nullable().default(null),
});
export type CourseMeta = z.infer<typeof CourseMeta>;

/**
 * THE course document. Import JSON (#4), MCP create_draft_course (#7), compile output (#5)
 * and the seed fixture all parse with this schema and are written by the same
 * store.courseStatements(). Its JSON Schema (z.toJSONSchema) is the published import schema.
 */
export const DraftCourse = z
  .object({
    meta: CourseMeta,
    sources: z.array(SourceDoc).min(1).max(3),
    lessons: z.array(Lesson).min(1),
  })
  .superRefine((course, ctx) => {
    const docIds = new Set<string>();
    course.sources.forEach((d, i) => {
      if (docIds.has(d.id)) ctx.addIssue({ code: 'custom', path: ['sources', i, 'id'], message: `duplicate source doc ${d.id}` });
      docIds.add(d.id);
    });
    const earlier = new Set<string>();
    course.lessons.forEach((l, i) => {
      if (earlier.has(l.slug)) ctx.addIssue({ code: 'custom', path: ['lessons', i, 'slug'], message: `duplicate lesson slug ${l.slug}` });
      l.prerequisites.forEach((p, pi) => {
        if (!earlier.has(p)) {
          ctx.addIssue({
            code: 'custom',
            path: ['lessons', i, 'prerequisites', pi],
            message: `prerequisite ${p} must name an earlier lesson`,
          });
        }
      });
      earlier.add(l.slug);
    });
    // Citations resolving to chunks is NOT here: slop check rule 2 reports it with a path.
  });
export type DraftCourse = z.infer<typeof DraftCourse>;

/**
 * A course with its slop check report attached. Seeds are hand-written in this shape;
 * publish (#4) produces it from a DraftCourse plus the verifier's output.
 */
export const VerifiedCourse = DraftCourse.safeExtend({ verification: CourseVerificationInput }).superRefine(
  (course, ctx) => {
    const known = new Set(course.sources.flatMap((d) => d.chunks.map((c) => c.id as string)));
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
    const checkCites = (path: (string | number)[], cites: readonly string[]) =>
      cites.forEach((c, i) => {
        if (!known.has(c)) issue([...path, 'cites', i], `cite ${c} is not a chunk of any source`);
      });

    const reports = course.verification.lessons;
    if (reports.length !== course.lessons.length || reports.some((r, i) => r.lesson !== course.lessons[i]?.slug)) {
      issue(['verification', 'lessons'], 'verification lessons must match lessons by slug, in the same order');
    }

    course.lessons.forEach((lesson, li) => {
      const report = reports[li];
      lesson.blocks.forEach((b, bi) => checkCites(['lessons', li, 'blocks', bi], b.cites));
      lesson.quiz.forEach((q, qi) => checkCites(['lessons', li, 'quiz', qi], q.cites));
      if (!report || report.lesson !== lesson.slug) return;
      const at = (...rest: (string | number)[]) => ['verification', 'lessons', li, ...rest];

      const sentences = lesson.blocks.flatMap((b) => (b.kind === 'prose' ? splitSentences(b.id, b.md).map((s) => ({ s, b })) : []));
      const claimIds = report.claims.map((c) => c.claimId as string);
      const expected = sentences.map(({ s }) => s.claimId as string);
      if (claimIds.length !== expected.length || claimIds.some((id, i) => id !== expected[i])) {
        issue(at('claims'), `claim ids must equal the sentence splitter's output: expected [${expected.join(', ')}], got [${claimIds.join(', ')}]`);
      } else {
        report.claims.forEach((c, ci) => {
          const { s, b } = sentences[ci]!;
          if (c.text !== s.md) issue(at('claims', ci, 'text'), `claim text differs from sentence "${s.md}"`);
          if (c.blockId !== b.id) issue(at('claims', ci, 'blockId'), `claim belongs to block ${b.id}`);
          if (c.cites.join() !== b.cites.join()) issue(at('claims', ci, 'cites'), 'claim cites must equal its block cites');
          if (c.label === 'contradicted') issue(at('claims', ci, 'label'), 'a published course has no contradicted claim');
        });
      }

      const equationBlocks = lesson.blocks.filter((b) => b.kind === 'equation').map((b) => b.id as string);
      const verdictBlocks = report.equations.map((e) => e.blockId as string);
      if (equationBlocks.join() !== verdictBlocks.join()) {
        issue(at('equations'), `equation verdicts must cover exactly [${equationBlocks.join(', ')}], one each, in order`);
      }
      report.equations.forEach((e, ei) => {
        if (e.matchedChunkId && !known.has(e.matchedChunkId)) issue(at('equations', ei, 'matchedChunkId'), 'matched chunk is not a source chunk');
      });

      const quizIds = lesson.quiz.map((q) => q.id as string);
      if (quizIds.join() !== report.quizzes.map((q) => q.quizItemId as string).join()) {
        issue(at('quizzes'), `quiz verdicts must cover exactly [${quizIds.join(', ')}], one each, in order`);
      }
    });
  },
);
export type VerifiedCourse = z.infer<typeof VerifiedCourse>;

/** Lookup helper used by reader and store. */
export function chunkIndex(course: Pick<DraftCourse, 'sources'>): ReadonlyMap<ChunkId, { chunk: Chunk; doc: SourceDoc }> {
  const index = new Map<ChunkId, { chunk: Chunk; doc: SourceDoc }>();
  for (const doc of course.sources) for (const chunk of doc.chunks) index.set(chunk.id, { chunk, doc });
  return index;
}
