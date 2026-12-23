import { type Lesson, type LessonSlug, type LessonVerification, equationClaimId } from '~/domain';
import type { Acceptance, Blocker, GateResult, JudgeStamp, LessonState } from './index';

/** Sets `accepted` on an unsupported sentence or judged-unsupported equation whose id and text both still match. Equation text is the block's current LaTeX. */
export function mergeAcceptances(
  verification: LessonVerification,
  accepted: readonly Acceptance[],
  lesson: Pick<Lesson, 'blocks'>,
): LessonVerification {
  const reasonFor = (claimId: string, text: string) => accepted.find((a) => a.claimId === claimId && a.text === text)?.reason;
  const latex = new Map(lesson.blocks.flatMap((b) => (b.kind === 'equation' ? [[b.id, b.latex] as const] : [])));
  return {
    ...verification,
    claims: verification.claims.map((c) => {
      const reason = c.label === 'unsupported' ? reasonFor(c.claimId, c.text) : undefined;
      return { ...c, accepted: reason === undefined ? null : { reason } };
    }),
    equations: verification.equations.map((e) => {
      const text = latex.get(e.blockId);
      const reason = e.judged === 'unsupported' && text !== undefined ? reasonFor(equationClaimId(e.blockId), text) : undefined;
      return { ...e, accepted: reason === undefined ? null : { reason } };
    }),
  };
}

function lessonBlockers(slug: LessonSlug, state: LessonState): Blocker[] {
  if (state.kind !== 'fresh') return [{ kind: state.kind, lesson: slug }];
  const v = state.verification;
  return [
    ...v.codeChecks.map((failure): Blocker => ({ kind: 'code-check', lesson: slug, failure })),
    ...v.claims.filter((c) => c.label === 'contradicted').map((c): Blocker => ({ kind: 'contradicted', lesson: slug, claimId: c.claimId })),
    ...v.equations.filter((e) => e.judged === 'contradicted').map((e): Blocker => ({ kind: 'contradicted', lesson: slug, claimId: equationClaimId(e.blockId) })),
    ...v.quizzes.filter((q) => !q.agrees).map((q): Blocker => ({ kind: 'quiz-disagrees', lesson: slug, quizItemId: q.quizItemId, blind: q.blindAnswer })),
    ...v.claims.filter((c) => c.label === 'unsupported' && !c.accepted).map((c): Blocker => ({ kind: 'unsupported', lesson: slug, claimId: c.claimId })),
    ...v.equations.filter((e) => e.judged === 'unsupported' && !e.accepted).map((e): Blocker => ({ kind: 'unsupported', lesson: slug, claimId: equationClaimId(e.blockId) })),
  ];
}

/** The only list of publish rules. `verification` in each fresh state already has acceptances merged. */
export function publishGate(lessons: readonly { slug: LessonSlug; state: LessonState }[]): GateResult {
  if (lessons.length === 0) throw new Error('a course has at least one lesson to gate');
  const blockers = lessons.flatMap((l) => lessonBlockers(l.slug, l.state));
  if (blockers.length > 0) return { open: false, blockers };

  const fresh = lessons.flatMap((l) => (l.state.kind === 'fresh' ? [l.state] : []));
  const stamped = fresh.filter((s): s is typeof s & { judge: JudgeStamp } => s.judge !== null);
  const latest = <T extends { checkedAt: number }>(xs: readonly T[]) => xs.reduce((a, b) => (b.checkedAt > a.checkedAt ? b : a));
  return {
    open: true,
    report: {
      checkedAt: new Date(latest(fresh).checkedAt).toISOString(),
      judge: stamped.length > 0 ? latest(stamped).judge : null,
      lessons: fresh.map((s) => s.verification),
    },
  };
}
