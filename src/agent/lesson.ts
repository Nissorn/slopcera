import {
  type BlockId,
  type ChunkId,
  type ClaimId,
  type ClaimLabel,
  type EquationVerdict,
  type LessonSlug,
  type OptionId,
  type QuizItemId,
  type SentenceStatus,
  type VerificationCounts,
  sentenceStatus,
  splitSentences,
  summarize,
} from '~/domain';
import type { ReaderLesson } from '~/store';

export interface SentenceMark {
  claimId: ClaimId;
  text: string;
  status: SentenceStatus;
  cites: ChunkId[];
  /** The creator's reason for an accepted sentence, or the judge's reason for an unsupported one. */
  reason: string | null;
}

export type AgentBlock =
  | { id: BlockId; kind: 'prose'; sentences: SentenceMark[] }
  | {
      id: BlockId;
      kind: 'equation';
      latex: string;
      origin: 'quoted' | 'derived';
      status: EquationVerdict['status'];
      judged: ClaimLabel | null;
      matched: ChunkId | null;
      acceptedReason: string | null;
      cites: ChunkId[];
    }
  | { id: BlockId; kind: 'code'; lang: string; code: string; cites: ChunkId[] };

export interface AgentQuiz {
  id: QuizItemId;
  stem: string;
  /** `likelyMisconception` is present only with answers: a note exists for every wrong option, so it would give the answer away. */
  options: { id: OptionId; text: string; likelyMisconception?: string | null }[];
  answer?: OptionId;
  explanation?: string;
  cites: ChunkId[];
  solverAgrees: boolean;
}

export interface AgentLesson {
  course: string;
  version: number;
  slug: LessonSlug;
  title: string;
  position: number;
  blocks: AgentBlock[];
  quiz: AgentQuiz[];
  /** Only the chunks the lesson cites, in document order. */
  passages: { chunkId: ChunkId; doc: string; page: number; md: string }[];
  counts: VerificationCounts;
}

export function agentLesson(reader: ReaderLesson, opts: { answers: boolean }): AgentLesson {
  const { lesson, verification } = reader;
  const claims = new Map(verification.claims.map((c) => [c.claimId as string, c]));
  const cited = new Set<ChunkId>();
  const cite = (ids: readonly ChunkId[]) => {
    ids.forEach((id) => cited.add(id));
    return [...ids];
  };

  const blocks = lesson.blocks.map((b): AgentBlock => {
    switch (b.kind) {
      case 'prose':
        return {
          id: b.id,
          kind: 'prose',
          sentences: splitSentences(b.id, b.md).map((s) => {
            const verdict = claims.get(s.claimId);
            if (!verdict) throw new Error(`no verdict for claim ${s.claimId} in lesson ${lesson.slug}`);
            const status = sentenceStatus(verdict);
            return {
              claimId: s.claimId,
              text: s.md,
              status,
              cites: cite(verdict.cites),
              reason: status === 'accepted' ? verdict.accepted!.reason : status === 'unsupported' ? verdict.reason : null,
            };
          }),
        };
      case 'equation': {
        const verdict = verification.equations.find((e) => e.blockId === b.id);
        if (!verdict) throw new Error(`no equation verdict for block ${b.id} in lesson ${lesson.slug}`);
        if (verdict.matchedChunkId) cited.add(verdict.matchedChunkId);
        return {
          id: b.id,
          kind: 'equation',
          latex: b.latex,
          origin: b.origin,
          status: verdict.status,
          judged: verdict.judged,
          matched: verdict.matchedChunkId,
          acceptedReason: verdict.accepted?.reason ?? null,
          cites: cite(b.cites),
        };
      }
      case 'code':
        return { id: b.id, kind: 'code', lang: b.lang, code: b.code, cites: cite(b.cites) };
    }
  });

  const quiz = lesson.quiz.map((q): AgentQuiz => {
    const solver = verification.quizzes.find((v) => v.quizItemId === q.id);
    if (!solver) throw new Error(`no solver verdict for quiz item ${q.id} in lesson ${lesson.slug}`);
    return {
      id: q.id,
      stem: q.stem,
      options: q.options.map((o) => (opts.answers ? { id: o.id, text: o.text, likelyMisconception: o.misconception?.note ?? null } : { id: o.id, text: o.text })),
      ...(opts.answers ? { answer: q.correct, explanation: q.explanation } : {}),
      cites: cite(q.cites),
      solverAgrees: solver.agrees,
    };
  });

  return {
    course: reader.course.slug,
    version: reader.course.version,
    slug: lesson.slug,
    title: lesson.title,
    position: reader.outline.findIndex((l) => l.slug === lesson.slug) + 1,
    blocks,
    quiz,
    passages: [...reader.passages.values()]
      .filter((p) => cited.has(p.chunk.id))
      .map((p) => ({ chunkId: p.chunk.id, doc: p.doc.title, page: p.chunk.page, md: p.chunk.md })),
    counts: summarize([verification]),
  };
}
