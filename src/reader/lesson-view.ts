import type {
  BlockId,
  Chunk,
  ChunkId,
  CourseId,
  CourseSlug,
  Lesson,
  LessonRowId,
  LessonSlug,
  LessonVerification,
  OptionId,
  QuizItemId,
  SentenceStatus,
  SourceDoc,
  VerificationCounts,
  VerifiedCourse,
} from '~/domain';
import { chunkIndex, lessonRowId, sentenceStatus, splitSentences, summarize } from '~/domain';
import { blockHtml, inlineHtml } from './inline-md';

/**
 * Everything one lesson page reads, so an on-demand page loads one lesson, not the whole course.
 * `chunks` needs only the chunks this lesson cites.
 */
export interface LessonViewInput {
  course: { id: CourseId; slug: CourseSlug; title: string; summary: string; version: number; counts: VerificationCounts };
  outline: readonly { slug: LessonSlug; title: string }[];
  lesson: Lesson;
  verification: LessonVerification;
  chunks: ReadonlyMap<ChunkId, { chunk: Pick<Chunk, 'page' | 'md'>; doc: Pick<SourceDoc, 'title' | 'url'> }>;
  macros: Readonly<Record<string, string>>;
  /** Where module and pager links point. Defaults to the learner URLs. */
  lessonHref?: (lesson: LessonSlug) => string;
}

export interface LessonView {
  lessonId: LessonRowId;
  youtubeId: string | null;
  course: { slug: CourseSlug; title: string; summary: string; counts: VerificationCounts };
  lesson: { slug: LessonSlug; title: string; position: number; total: number; readingMinutes: number };
  modules: readonly { slug: LessonSlug; title: string; href: string; current: boolean }[];
  prerequisites: readonly { slug: LessonSlug; title: string; href: string }[];
  prev: { title: string; href: string } | null;
  next: { title: string; href: string } | null;
  blocks: readonly BlockView[];
  quiz: readonly QuizView[];
  sources: readonly SourceChunkView[];
  lessonCounts: VerificationCounts;
  hasMath: boolean;
  macros: Readonly<Record<string, string>>;
}

export interface CiteRef {
  chunkId: ChunkId;
  page: number;
  popoverId: string;
}

export type BlockView =
  | {
      kind: 'prose';
      id: BlockId;
      anchor: string;
      paragraphs: readonly (readonly SentenceView[])[];
      cites: readonly CiteRef[];
    }
  | {
      kind: 'equation';
      id: BlockId;
      anchor: string;
      latex: string;
      chip: { status: 'verbatim' | 'unverified' | 'mismatch'; label: string };
      acceptedReason: string | null;
      cites: readonly CiteRef[];
    }
  | { kind: 'code'; id: BlockId; anchor: string; lang: string; code: string; cites: readonly CiteRef[] };

export interface SentenceView {
  claimId: string;
  html: string;
  status: SentenceStatus;
  acceptedReason: string | null;
  cites: readonly CiteRef[];
}

export interface QuizView {
  id: QuizItemId;
  domId: string;
  stemHtml: string;
  options: readonly {
    id: OptionId;
    html: string;
    correct: boolean;
    feedback:
      | { kind: 'correct'; explanationHtml: string }
      | { kind: 'misconception'; noteHtml: string; href: string; blockLabel: string }
      | { kind: 'incorrect'; correct: OptionId };
  }[];
}

export interface SourceChunkView extends CiteRef {
  docTitle: string;
  docUrl: string | null;
  html: string;
}

export function href(course: CourseSlug, lesson?: LessonSlug, block?: BlockId): string {
  const path = lesson ? `/courses/${course}/${lesson}/` : `/courses/${course}/`;
  return block ? `${path}#b-${block}` : path;
}

const WORDS_PER_MINUTE = 200;

const PARAGRAPH_BREAK = /\n[ \t]*\n/;

function plainLabel(md: string): string {
  const text = md.replace(/\$+([^$]*)\$+/g, '$1').replace(/[*`]/g, '');
  return text.length > 48 ? `${text.slice(0, 47).trimEnd()}…` : text;
}

function readingMinutes(blocks: Lesson['blocks']): number {
  const words = blocks.reduce((n, b) => n + (b.kind === 'prose' ? b.md.split(/\s+/).length : 0), 0);
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

/** The seed pages' adapter: a static VerifiedCourse to one lesson's input. */
export function seedLessonInput(course: VerifiedCourse, slug: LessonSlug, stored: { id: CourseId; version: number }): LessonViewInput {
  const index = course.lessons.findIndex((l) => l.slug === slug);
  const lesson = course.lessons[index];
  const verification = course.verification.lessons[index];
  if (!lesson || !verification) throw new Error(`course ${course.meta.slug} has no lesson ${slug}`);
  return {
    course: { ...stored, slug: course.meta.slug, title: course.meta.title, summary: course.meta.summary, counts: summarize(course.verification.lessons) },
    outline: course.lessons.map((l) => ({ slug: l.slug, title: l.title })),
    lesson,
    verification,
    chunks: chunkIndex(course),
    macros: Object.assign({}, ...course.sources.map((d) => d.macros)) as Record<string, string>,
  };
}

export function lessonView(input: LessonViewInput): LessonView {
  const { course, lesson, verification: verdicts, chunks } = input;
  const slug = lesson.slug;
  const index = input.outline.findIndex((l) => l.slug === slug);
  const lessonHref = input.lessonHref ?? ((l: LessonSlug) => href(course.slug, l));

  const cited = new Map<ChunkId, SourceChunkView>();
  const cite = (id: ChunkId): CiteRef => {
    const hit = chunks.get(id);
    if (!hit) throw new Error(`cite ${id} is not a chunk of course ${course.slug}`);
    const ref: CiteRef = { chunkId: id, page: hit.chunk.page, popoverId: `src-${id}` };
    if (!cited.has(id)) {
      cited.set(id, { ...ref, docTitle: hit.doc.title, docUrl: hit.doc.url, html: blockHtml(hit.chunk.md) });
    }
    return ref;
  };

  const verdictById = new Map(verdicts.claims.map((c) => [c.claimId as string, c]));
  const blockLabels = new Map<BlockId, string>(
    lesson.blocks.map((b) => [
      b.id,
      b.kind === 'prose' ? plainLabel(b.md) : b.kind === 'equation' ? 'the equation' : 'the code example',
    ]),
  );

  const blocks: BlockView[] = lesson.blocks.map((b) => {
    const anchor = `b-${b.id}`;
    const cites = b.cites.map(cite);
    switch (b.kind) {
      case 'prose': {
        const paragraphs: SentenceView[][] = [];
        let prevEnd = -1;
        for (const s of splitSentences(b.id, b.md)) {
          const verdict = verdictById.get(s.claimId);
          if (!verdict) throw new Error(`no verdict for claim ${s.claimId} in lesson ${slug}`);
          const startsParagraph = prevEnd < 0 || PARAGRAPH_BREAK.test(b.md.slice(prevEnd, s.start));
          if (startsParagraph) paragraphs.push([]);
          paragraphs[paragraphs.length - 1]!.push({
            claimId: s.claimId,
            html: inlineHtml(s.md),
            status: sentenceStatus(verdict),
            acceptedReason: verdict.accepted?.reason ?? null,
            cites,
          });
          prevEnd = s.end;
        }
        return { kind: 'prose', id: b.id, anchor, paragraphs, cites };
      }
      case 'equation': {
        const verdict = verdicts.equations.find((e) => e.blockId === b.id);
        if (!verdict) throw new Error(`no equation verdict for block ${b.id} in lesson ${slug}`);
        const matched = verdict.matchedChunkId ? chunks.get(verdict.matchedChunkId) : undefined;
        const label =
          verdict.status === 'verbatim'
            ? `Verbatim · page ${matched?.chunk.page ?? '?'}`
            : verdict.status === 'mismatch'
              ? 'Mismatch'
              : b.origin === 'derived'
                ? 'Derived · unverified'
                : 'Unverified';
        return {
          kind: 'equation',
          id: b.id,
          anchor,
          latex: b.latex,
          chip: { status: verdict.status, label },
          acceptedReason: verdict.accepted?.reason ?? null,
          cites,
        };
      }
      case 'code':
        return { kind: 'code', id: b.id, anchor, lang: b.lang, code: b.code, cites };
    }
  });

  const quiz: QuizView[] = lesson.quiz.map((q) => {
    q.cites.forEach(cite);
    return {
      id: q.id,
      domId: `q-${q.id}`,
      stemHtml: inlineHtml(q.stem),
      options: q.options.map((o) => ({
        id: o.id,
        html: inlineHtml(o.text),
        correct: o.id === q.correct,
        feedback:
          o.id === q.correct
            ? { kind: 'correct', explanationHtml: inlineHtml(q.explanation) }
            : o.misconception
              ? {
                  kind: 'misconception',
                  noteHtml: inlineHtml(o.misconception.note),
                  href: `#b-${o.misconception.block}`,
                  blockLabel: blockLabels.get(o.misconception.block) ?? 'the lesson',
                }
              : { kind: 'incorrect', correct: q.correct },
      })),
    };
  });

  const sources = [...cited.values()];
  const html = [
    ...blocks.flatMap((b) => (b.kind === 'prose' ? b.paragraphs.flat().map((s) => s.html) : [])),
    ...quiz.flatMap((q) => [q.stemHtml, ...q.options.flatMap((o) => [o.html, JSON.stringify(o.feedback)])]),
    ...sources.map((s) => s.html),
  ];

  const at = (i: number) => {
    const l = input.outline[i];
    return l ? { title: l.title, href: lessonHref(l.slug) } : null;
  };
  const titleOf = new Map(input.outline.map((l) => [l.slug, l.title]));

  return {
    lessonId: lessonRowId(course.id, course.version, slug),
    youtubeId: lesson.youtubeId,
    course: { slug: course.slug, title: course.title, summary: course.summary, counts: course.counts },
    lesson: { slug, title: lesson.title, position: index + 1, total: input.outline.length, readingMinutes: readingMinutes(lesson.blocks) },
    modules: input.outline.map((l) => ({ slug: l.slug, title: l.title, href: lessonHref(l.slug), current: l.slug === slug })),
    prerequisites: lesson.prerequisites.map((p) => ({
      slug: p,
      title: titleOf.get(p) ?? p,
      href: lessonHref(p),
    })),
    prev: at(index - 1),
    next: at(index + 1),
    blocks,
    quiz,
    sources,
    lessonCounts: summarize([verdicts]),
    hasMath: blocks.some((b) => b.kind === 'equation') || html.some((h) => h.includes('data-tex')),
    macros: input.macros,
  };
}
