import { describe, expect, it } from 'vitest';
import type { Judge, JudgeInput } from '~/ai';
import type { ClaimLabel } from '~/domain';
import { checkVariants, demoProblems } from '../../scripts/lib/planted-check';
import { seedCourses } from '../../seed';
import { plantedDraft, plantedPlan } from '../../seed/demo/planted';

const planted = plantedDraft(seedCourses().find((c) => c.meta.slug === plantedPlan().course)!);
const lesson = planted.draft.lessons[0]!;
const text = (id: string) => {
  const b = lesson.blocks.find((x) => x.id === id)!;
  return b.kind === 'equation' ? b.latex : b.kind === 'prose' ? b.md : b.code;
};
const PLANTED_EQUATION = text('update');
const PLANTED_SENTENCE = 'The point moves first, and then the velocity is updated.';

/** Answers each claim from a table of exact texts, and every quiz with its own key. */
const judge = (labels: Record<string, ClaimLabel>): Judge => ({
  promptVersion: 'scripted',
  async judgeLesson(input: JudgeInput) {
    return {
      kind: 'ok',
      modelRef: 'scripted/judge',
      cached: false,
      usage: null,
      value: {
        claims: input.claims.map((c) => ({ claimId: c.claimId, label: labels[c.text] ?? 'supported', p: 1, reason: null })),
        quizzes: input.quizzes.map((q) => ({ quizItemId: q.quizItemId, answer: lesson.quiz.find((x) => x.id === q.quizItemId)!.correct })),
      },
    };
  },
});

const problemsFor = async (labels: Record<string, ClaimLabel>) => {
  const variants = await checkVariants(planted, judge(labels));
  return { variants, problems: demoProblems(planted, variants) };
};

describe('checking every planted and restored combination', () => {
  it('plants one wrong equation and one contradicted sentence in the fixture', () => {
    expect(planted.plantedBlocks).toEqual(['idea', 'update']);
    expect(PLANTED_SENTENCE).toContain('moves first');
    expect(text('idea')).toContain(PLANTED_SENTENCE);
  });

  it('covers all four combinations, and only the fully restored one opens the gate', async () => {
    const { variants, problems } = await problemsFor({ [PLANTED_EQUATION]: 'contradicted', [PLANTED_SENTENCE]: 'contradicted' });
    expect(problems).toEqual([]);
    expect(variants.map((v) => [v.restored, v.gate.open])).toEqual([
      [[], false],
      [['idea'], false],
      [['update'], false],
      [['idea', 'update'], true],
    ]);
  });

  it('fails when the judge calls the planted equation and sentence supported', async () => {
    const { problems } = await problemsFor({});
    expect(problems).toEqual([
      expect.stringContaining('planted sentence idea#s1 was not flagged red'),
      expect.stringContaining('planted equation update was not flagged red'),
    ]);
  });

  it('fails when the judge only calls the planted equation unsupported, which shows amber', async () => {
    const { problems } = await problemsFor({ [PLANTED_EQUATION]: 'unsupported', [PLANTED_SENTENCE]: 'contradicted' });
    expect(problems).toEqual([expect.stringContaining('planted equation update was not flagged red')]);
  });

  it('fails when a restored sentence is still flagged, so the gate cannot open', async () => {
    const original = 'The velocity is updated first, and then the point moves along it.';
    const { problems } = await problemsFor({ [PLANTED_EQUATION]: 'contradicted', [PLANTED_SENTENCE]: 'contradicted', [original]: 'unsupported' });
    expect(problems).toEqual([expect.stringContaining('the publish gate stays closed with every planted block restored: unsupported idea#s1')]);
  });

  it('refuses a plan whose edit equals the original after the form normalises it, or names no block', () => {
    const course = seedCourses().find((c) => c.meta.slug === plantedPlan().course)!;
    const original = course.lessons.find((l) => l.slug === lesson.slug)!.blocks.find((b) => b.id === 'beta')!;
    const edits = (block: string, text: string) => ({ ...plantedPlan(), edits: [{ block: block as never, text }] });
    expect(() => plantedDraft(course, edits('beta', `\r\n ${(original as { md: string }).md} \r\n`))).toThrow('equals its original');
    expect(() => plantedDraft(course, edits('nope', 'x'))).toThrow('has no block nope');
  });
});
