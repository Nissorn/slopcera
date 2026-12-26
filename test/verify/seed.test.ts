import { describe, expect, it } from 'vitest';
import { scriptedJudge } from '~/ai';
import { DraftCourse, VerifiedCourse, type ClaimId, type ClaimLabel, type OptionId, type QuizItemId } from '~/domain';
import { checkCourse, mergeAcceptances } from '~/verify';
import { seedCourse } from '../../seed';

describe('the seed course', () => {
  const seed = seedCourse('gradient-descent-primer');
  const course = DraftCourse.parse(seed);

  const labels = Object.fromEntries([
    ...seed!.verification.lessons.flatMap((l) => l.claims.map((c) => [c.claimId, { label: c.label, p: c.p, reason: c.reason ?? 'seed' }])),
    ...seed!.verification.lessons.flatMap((l) => l.equations.filter((e) => e.judged).map((e) => [`${e.blockId}#eq`, { label: e.judged!, p: 0.9, reason: 'seed' }])),
  ]) as Record<ClaimId, { label: ClaimLabel; p: number; reason: string }>;
  const blind = Object.fromEntries(seed!.verification.lessons.flatMap((l) => l.quizzes.map((q) => [q.quizItemId, q.blindAnswer]))) as Record<QuizItemId, OptionId | null>;

  it('passes every code check and, with its stored acceptances merged, reproduces its stored verdicts', async () => {
    const judge = scriptedJudge({ labels, blind });
    const checks = await checkCourse(course, judge);
    expect(judge.calls, 'one request per lesson').toBe(course.lessons.length);
    checks.forEach((check, i) => {
      const stored = seed!.verification.lessons[i]!;
      expect(check.kind).toBe('checked');
      if (check.kind !== 'checked') return;
      expect(check.verification.codeChecks, stored.lesson).toEqual([]);
      expect(check.verification.equations, stored.lesson).toEqual(stored.equations);
      expect(check.verification.quizzes, stored.lesson).toEqual(stored.quizzes);
      const accepted = stored.claims.flatMap((c) => (c.accepted ? [{ claimId: c.claimId, text: c.text, reason: c.accepted.reason }] : []));
      const merged = mergeAcceptances(check.verification, accepted, course.lessons[i]!);
      expect(merged.claims.map(({ reason, ...c }) => c), stored.lesson).toEqual(stored.claims.map(({ reason, ...c }) => c));
    });
  });

  it('assembles into a course the reader accepts, in the order its schema demands', async () => {
    const checks = await checkCourse(course, scriptedJudge({ labels, blind }));
    const lessons = checks.map((c) => (c.kind === 'checked' ? c.verification : null));
    expect(() => VerifiedCourse.parse({ ...course, verification: { checkedAt: '2026-12-23T00:00:00Z', judge: null, lessons } })).not.toThrow();
  });
});
