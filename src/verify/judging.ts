import type { JudgeInput, JudgeOutput } from '~/ai';
import {
  type Chunk,
  type ChunkId,
  type ClaimId,
  type ClaimLabel,
  type ClaimVerdict,
  type CodeCheckFailure,
  type EquationVerdict,
  type LessonVerification,
  type QuizVerdict,
  equationClaimId,
} from '~/domain';
import type { EquationFinding, ProseSentences } from './code-checks';
import type { LessonCheckInput } from './index';

/** A judged `supported` under this probability counts as unsupported. A contradiction stays one at any p, so it cannot become acceptable. */
export const MIN_JUDGE_P = 0.6;

const UNCITED_REASON = 'This block cites no source passage.';

interface Settled {
  label: ClaimLabel;
  p: number;
  reason: string | null;
}

function settle(label: ClaimLabel, p: number): Settled {
  if (p < MIN_JUDGE_P && label === 'supported') {
    return { label: 'unsupported', p, reason: `The judge leaned ${label} at p=${p.toFixed(2)}, below ${MIN_JUDGE_P}, so this counts as unsupported.` };
  }
  switch (label) {
    case 'supported':
      return { label, p, reason: null };
    case 'unsupported':
      return { label, p, reason: 'The cited passages do not support this.' };
    case 'contradicted':
      return { label, p, reason: 'The cited passages contradict this.' };
  }
}

interface Claim {
  claimId: ClaimId;
  text: string;
  chunks: Chunk[];
}

const resolved = (cites: readonly ChunkId[], chunks: LessonCheckInput['chunks']) => cites.flatMap((id) => chunks.get(id) ?? []);

export interface JudgePlan {
  /** Null when nothing is judgeable, so no request is made. */
  request: JudgeInput | null;
  finish(answers: JudgeOutput | null, codeChecks: CodeCheckFailure[]): LessonVerification;
}

/** Decides what goes to the judge, and turns its answers (or the lack of them) into the lesson's verdicts. */
export function planJudging(input: LessonCheckInput, prose: readonly ProseSentences[], equations: readonly EquationFinding[]): JudgePlan {
  const { lesson, chunks } = input;
  const blockCites = new Map(lesson.blocks.map((b) => [b.id, b.cites]));

  const sentenceClaims = prose.flatMap((p) =>
    p.sentences.map((s) => ({ blockId: p.blockId, claim: { claimId: s.claimId, text: s.md, chunks: resolved(blockCites.get(p.blockId)!, chunks) } })),
  );
  const equationClaims = equations
    .filter((e) => e.status !== 'verbatim')
    .map((e) => ({ finding: e, claim: { claimId: equationClaimId(e.blockId), text: e.latex, chunks: resolved(blockCites.get(e.blockId)!, chunks) } }));
  const quizzes = lesson.quiz.map((q) => ({ item: q, chunks: resolved(q.cites, chunks) }));

  const judgeable = (c: Claim) => c.chunks.length > 0;
  const request: JudgeInput = {
    lesson: lesson.slug,
    claims: [...sentenceClaims.map((s) => s.claim), ...equationClaims.map((e) => e.claim)].filter(judgeable),
    quizzes: quizzes
      .filter((q) => q.chunks.length > 0)
      .map(({ item, chunks }) => ({ quizItemId: item.id, stem: item.stem, options: item.options.map((o) => ({ id: o.id, text: o.text })), chunks })),
  };

  return {
    request: request.claims.length + request.quizzes.length > 0 ? request : null,
    finish(answers, codeChecks) {
      const answered = new Map(answers?.claims.map((c) => [c.claimId, c]));
      const settleClaim = (c: Claim): Settled => {
        if (!judgeable(c)) return { label: 'unsupported', p: 1, reason: UNCITED_REASON };
        const a = answered.get(c.claimId);
        if (!a) throw new Error(`the judge returned no answer for claim ${c.claimId}`);
        return settle(a.label, a.p);
      };

      const claims = sentenceClaims.map(({ blockId, claim }): ClaimVerdict => ({
        claimId: claim.claimId,
        blockId,
        text: claim.text,
        cites: [...blockCites.get(blockId)!],
        ...settleClaim(claim),
        accepted: null,
      }));

      const judgedEquation = new Map(equationClaims.map(({ finding, claim }) => [finding.blockId, settleClaim(claim).label]));
      const equationVerdicts = equations.map((e): EquationVerdict => ({
        blockId: e.blockId,
        status: e.status,
        matchedChunkId: e.matchedChunkId,
        judged: judgedEquation.get(e.blockId) ?? null,
        accepted: null,
      }));

      const blind = new Map(answers?.quizzes.map((q) => [q.quizItemId, q.answer]));
      const quizVerdicts = quizzes.map(({ item, chunks }): QuizVerdict => {
        const blindAnswer = chunks.length > 0 ? (blind.get(item.id) ?? null) : null;
        return { quizItemId: item.id, blindAnswer, agrees: blindAnswer === item.correct };
      });

      return { lesson: lesson.slug, codeChecks, claims, equations: equationVerdicts, quizzes: quizVerdicts };
    },
  };
}
