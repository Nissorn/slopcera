import { describe, expect, it } from 'vitest';
import type { Judge, JudgeInput } from '~/ai';
import { type ClaimLabel, splitSentences } from '~/domain';
import { checkVariants, demoProblems } from '../../scripts/lib/planted-check';
import { seedCourses } from '../../seed';
import { plantedDraft, plantedPlan } from '../../seed/demo/planted';

const planted = plantedDraft(seedCourses().find((c) => c.meta.slug === plantedPlan().course)!);
const lesson = planted.draft.lessons[0]!;
// The plan names the blocks. The texts and claim ids come from the planted draft.
const EQUATION = lesson.blocks.find((b) => b.planted && b.kind === 'equation')!;
const PROSE = lesson.blocks.find((b) => b.planted && b.kind === 'prose')!;
const PLANTED_EQUATION = (EQUATION as { latex: string }).latex;
const originalSentences = splitSentences(PROSE.id, PROSE.planted!.original);
const plantedSentences = splitSentences(PROSE.id, (PROSE as { md: string }).md);
const changed = plantedSentences.findIndex((s) => !originalSentences.some((o) => o.md === s.md));
const PLANTED_SENTENCE = plantedSentences[changed]!.md;
const ORIGINAL_SENTENCE = originalSentences[changed]!.md;
const SENTENCE_CLAIM = plantedSentences[changed]!.claimId;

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
  it('plants one wrong equation and one changed sentence, each differing from its original', () => {
    expect(planted.plantedBlocks).toEqual([PROSE.id, EQUATION.id]);
    expect(PLANTED_SENTENCE).not.toBe(ORIGINAL_SENTENCE);
    expect(PLANTED_EQUATION).not.toBe(EQUATION.planted!.original);
  });

  it('covers all four combinations, and only the fully restored one opens the gate', async () => {
    const { variants, problems } = await problemsFor({ [PLANTED_EQUATION]: 'contradicted', [PLANTED_SENTENCE]: 'contradicted' });
    expect(problems).toEqual([]);
    expect(variants.map((v) => [v.restored, v.gate.open])).toEqual([
      [[], false],
      [[PROSE.id], false],
      [[EQUATION.id], false],
      [[PROSE.id, EQUATION.id], true],
    ]);
  });

  it('fails when the judge calls the planted equation and sentence supported', async () => {
    const { problems } = await problemsFor({});
    expect(problems).toEqual([
      expect.stringContaining(`planted sentence ${SENTENCE_CLAIM} was not flagged red`),
      expect.stringContaining(`planted equation ${EQUATION.id} was not flagged red`),
    ]);
  });

  it('fails when the judge only calls the planted equation unsupported, which shows amber', async () => {
    const { problems } = await problemsFor({ [PLANTED_EQUATION]: 'unsupported', [PLANTED_SENTENCE]: 'contradicted' });
    expect(problems).toEqual([expect.stringContaining(`planted equation ${EQUATION.id} was not flagged red`)]);
  });

  it('fails when a restored sentence is still flagged, so the gate cannot open', async () => {
    const { problems } = await problemsFor({ [PLANTED_EQUATION]: 'contradicted', [PLANTED_SENTENCE]: 'contradicted', [ORIGINAL_SENTENCE]: 'unsupported' });
    expect(problems).toEqual([expect.stringContaining(`the publish gate stays closed with every planted block restored: unsupported ${SENTENCE_CLAIM}`)]);
  });

  it('refuses a plan whose edit equals the original after the form normalises it, or names no block', () => {
    const course = seedCourses().find((c) => c.meta.slug === plantedPlan().course)!;
    const original = course.lessons.find((l) => l.slug === lesson.slug)!.blocks.find((b) => b.id === PROSE.id)!;
    const edits = (block: string, text: string) => ({ ...plantedPlan(), edits: [{ block: block as never, text }] });
    expect(() => plantedDraft(course, edits(PROSE.id, `\r\n ${(original as { md: string }).md} \r\n`))).toThrow('equals its original');
    expect(() => plantedDraft(course, edits('nope', 'x'))).toThrow('has no block nope');
  });
});
