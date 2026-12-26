import { describe, expect, it } from 'vitest';
import type { Judge, JudgeInput, JudgeOutput } from '~/ai';
import { type ClaimLabel, DraftCourse, type OptionId, type QuizItemId, splitSentences } from '~/domain';
import { seedCourses } from '../../seed';
import mutationsJson from '../../eval/mutations/gradient-descent-primer.json';
import { MutationFile, applyMutations } from '../../scripts/lib/mutations';
import { type Flag, runPlanted, scorePlanted } from '../../scripts/lib/planted';

const [fixture] = seedCourses();
const course = fixture!;
const draft = DraftCourse.parse(course);
const file = MutationFile.parse(mutationsJson);

const originalTexts = new Set(
  course.lessons.flatMap((l) => l.blocks.flatMap((b) => (b.kind === 'prose' ? splitSentences(b.id, b.md).map((s) => s.md) : b.kind === 'equation' ? [b.latex] : []))),
);
const originalKeys = Object.fromEntries(course.lessons.flatMap((l) => l.quiz.map((q) => [q.id, q.correct])));

type Claim = JudgeInput['claims'][number];
interface Script {
  label?: (claim: Claim, request: JudgeInput) => ClaimLabel | { label: ClaimLabel; p: number };
  blind?: (id: string) => OptionId | null;
  unavailable?: boolean;
}

/** A judge that knows the unmutated course: it contradicts any text the course did not originally have. */
function fakeJudge(script: Script = {}): Judge {
  const label = script.label ?? ((c: Claim) => (originalTexts.has(c.text) ? 'supported' : 'contradicted'));
  const blind = script.blind ?? ((id: string) => originalKeys[id] as OptionId);
  return {
    promptVersion: 'fake',
    async judgeLesson(input): ReturnType<Judge['judgeLesson']> {
      if (script.unavailable) return { kind: 'offline', message: 'no network' };
      const value: JudgeOutput = {
        claims: input.claims.map((c) => {
          const l = label(c, input);
          return { claimId: c.claimId, ...(typeof l === 'string' ? { label: l, p: 1 } : l), reason: null };
        }),
        quizzes: input.quizzes.map((q) => ({ quizItemId: q.quizItemId as QuizItemId, answer: blind(q.quizItemId) as OptionId })),
      };
      return { kind: 'ok', value, modelRef: 'fake/judge', cached: false, usage: null };
    },
  };
}

const run = (judge: Judge) => runPlanted({ course, mutations: file, judge, date: new Date('2026-12-24T00:00:00Z') });

describe('the committed fixture mutations', () => {
  it('apply cleanly, plant one error per claim, and keep claim ids stable', () => {
    const { course: mutated, planted } = applyMutations(draft, file);
    expect(planted).toHaveLength(file.mutations.length);
    expect(new Set(planted.map((p) => JSON.stringify(p.target))).size).toBe(planted.length);
    const ids = (c: DraftCourse) => c.lessons.flatMap((l) => l.blocks.flatMap((b) => (b.kind === 'prose' ? splitSentences(b.id, b.md).map((s) => s.claimId) : [])));
    expect(ids(mutated)).toEqual(ids(draft));
    expect(new Set(planted.map((p) => p.target.lesson)).size).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(mutated)).not.toEqual(JSON.stringify(draft));
  });
});

describe('mutations that no longer fit the course', () => {
  const one = (m: Record<string, unknown>) => MutationFile.parse({ course: 'gradient-descent-primer', mutations: [m] });
  const prose = { id: 'x', type: 'contradicted-sentence', lesson: 'what-is-gradient-descent', block: 'intro', replace: 'z' };

  it('fail loudly when the find string is missing', () => {
    expect(() => applyMutations(draft, one({ ...prose, find: 'not in the block' }))).toThrow(/is not in block intro/);
  });
  it('fail when the find string is ambiguous', () => {
    expect(() => applyMutations(draft, one({ ...prose, block: 'eta', find: '\\eta' }))).toThrow(/more than once/);
  });
  it('fail when the edit would damage two sentences', () => {
    expect(() => applyMutations(draft, one({ ...prose, find: 'step by step. It starts' }))).toThrow(/crosses a sentence boundary/);
  });
  it('fail when the edit changes the sentence count', () => {
    expect(() => applyMutations(draft, one({ ...prose, find: 'fastest.', replace: 'fastest. Really.' }))).toThrow(/sentence count/);
  });
  it('fail when two mutations hit the same claim', () => {
    const m = (id: string, find: string, replace: string) => ({ ...prose, id, find, replace });
    const both = MutationFile.parse({ course: 'gradient-descent-primer', mutations: [m('a', 'decreases', 'increases'), m('b', 'fastest', 'slowest')] });
    expect(() => applyMutations(draft, both)).toThrow(/one error per claim/);
  });
  it('fail when a text edit names the wrong kind of block', () => {
    expect(() => applyMutations(draft, one({ ...prose, type: 'wrong-equation', find: 'step' }))).toThrow(/not an equation/);
  });
  it('fail when the new answer key is the old one', () => {
    expect(() => applyMutations(draft, one({ id: 'k', type: 'wrong-answer-key', lesson: 'what-is-gradient-descent', quiz: 'direction', correct: 'A' }))).toThrow(/already the key/);
  });
});

describe('runPlanted with a judge that sees every planted error', () => {
  it('catches all, splits catches by detector, and shows the baseline flag', async () => {
    const result = await run(fakeJudge());
    const s = result.summary;
    expect(s.planted).toBe(12);
    expect(s.caught).toBe(12);
    expect(s.missed).toBe(0);
    expect(s.byType['wrong-equation']).toMatchObject({ planted: 3, caught: 3, caughtByCode: 2, caughtByJudge: 3 });
    expect(s.byType['contradicted-sentence']).toMatchObject({ planted: 6, caught: 6, caughtByCode: 0, caughtByJudge: 6 });
    expect(s.byType['wrong-answer-key']).toMatchObject({ planted: 2, caught: 2, caughtByCode: 0, caughtByJudge: 2 });
    expect(s.byType['wrong-answer-key (notes kept)']).toMatchObject({ planted: 1, caught: 1, caughtByCode: 1, caughtByJudge: 1 });
    // The fixture has one uncited, unaccepted sentence, so the unmutated course is already flagged there.
    expect(result.baselineFlags.map((f) => f.item)).toEqual(['what-is-gradient-descent/claim:aside#s0']);
    expect(result.falseAlarms).toEqual([expect.objectContaining({ item: 'what-is-gradient-descent/claim:aside#s0', detectors: ['code'], inBaseline: true })]);
    expect(result.judgeModels).toEqual(['fake/judge']);
  });

  it('counts a catch the baseline already had', async () => {
    const result = await runPlanted({
      course,
      mutations: MutationFile.parse({
        course: course.meta.slug,
        mutations: [{ id: 'on-uncited', type: 'contradicted-sentence', lesson: 'what-is-gradient-descent', block: 'aside', find: 'small batch', replace: 'large batch' }],
      }),
      judge: fakeJudge(),
    });
    expect(result.outcomes[0]).toMatchObject({ caught: true, detectors: ['code'], flaggedInBaseline: true });
    expect(result.summary.caughtAlreadyFlaggedInBaseline).toBe(1);
  });
});

describe('runPlanted with a lenient judge', () => {
  it('misses what only the judge can see and still gets what the code checks see', async () => {
    const lenient = fakeJudge({ label: () => 'supported', blind: (id) => ({ direction: 'B', 'too-large': 'C', 'too-small': 'C' })[id] as OptionId | undefined ?? (originalKeys[id] as OptionId) });
    const s = (await run(lenient)).summary;
    expect(s.caught).toBe(3);
    expect(s.missed).toBe(9);
    expect(s.catchRate).toBeCloseTo(0.25);
    expect(s.byDetector.judge).toMatchObject({ caught: 0 });
    expect(s.byDetector.code).toMatchObject({ caught: 3, caughtOnlyHere: 3 });
  });
});

describe('runPlanted with a judge that raises an unplanted item', () => {
  it('reports it as raised by mistake, by the judge, and new against the baseline', async () => {
    const noisy = fakeJudge({
      label: (claim, request) => {
        if (!originalTexts.has(claim.text)) return 'contradicted';
        const neighbourPlanted = request.claims.some((c) => !originalTexts.has(c.text));
        return neighbourPlanted && claim.claimId.startsWith('tradeoff#') ? 'unsupported' : 'supported';
      },
    });
    const result = await run(noisy);
    const alarm = result.falseAlarms.find((a) => a.item === 'step-size/claim:tradeoff#s0');
    expect(alarm).toMatchObject({ detectors: ['judge'], inBaseline: false });
    expect(result.summary.falseAlarms).toBe(2);
    expect(result.summary.falseAlarmsInBaseline).toBe(1);
    expect(result.summary.byDetector.judge.falseAlarms).toBe(1);
    expect(result.summary.byDetector.code.falseAlarms).toBe(1);
  });

  it('treats a below-threshold supported label as unsupported, as the gate does', async () => {
    const hesitant = fakeJudge({ label: (c) => (c.claimId === 'direction#s0' ? { label: 'supported', p: 0.3 } : originalTexts.has(c.text) ? 'supported' : 'contradicted') });
    expect((await run(hesitant)).summary.falseAlarms).toBe(1);
  });
});

describe('runPlanted when the judge is unavailable', () => {
  it('throws instead of reporting every error as missed', async () => {
    await expect(run(fakeJudge({ unavailable: true }))).rejects.toThrow(/judge was unavailable/);
  });
  it('refuses mutations written for another course', async () => {
    await expect(runPlanted({ course, mutations: { ...file, course: 'other' }, judge: fakeJudge() })).rejects.toThrow(/mutations are for other/);
  });
});

describe('scorePlanted', () => {
  const planted = [
    { id: 'p1', type: 'contradicted-sentence', target: { kind: 'claim' as const, lesson: 'l', block: 'b', claimId: 'b#s1' } },
    { id: 'p2', type: 'wrong-equation', target: { kind: 'equation' as const, lesson: 'l', block: 'e' } },
    { id: 'p3', type: 'wrong-answer-key', target: { kind: 'quiz' as const, lesson: 'l', quiz: 'q' } },
  ];
  const flag = (scope: Flag['scope'], detector: Flag['detector'] = 'judge', lesson = 'l'): Flag => ({ lesson, scope, detector, blocker: 'unsupported', message: 'm' });

  it('counts caught, missed, and raised by mistake', () => {
    const { outcomes, falseAlarms, summary } = scorePlanted({
      planted,
      flags: [flag({ kind: 'claim', block: 'b', claimId: 'b#s1' }), flag({ kind: 'claim', block: 'b', claimId: 'b#s0' }), flag({ kind: 'claim', block: 'b', claimId: 'b#s0' }, 'code')],
      baselineFlags: [],
      items: 10,
    });
    expect(outcomes.map((o) => o.caught)).toEqual([true, false, false]);
    expect(falseAlarms).toEqual([{ item: 'l/claim:b#s0', detectors: ['code', 'judge'], messages: ['m', 'm'], inBaseline: false }]);
    expect(summary).toMatchObject({ planted: 3, caught: 1, missed: 2, falseAlarms: 1 });
    expect(summary.falseAlarmRate).toBeCloseTo(1 / 7);
  });

  it('credits a block-level code check to a claim in that block but not to a claim in another block', () => {
    const { outcomes, falseAlarms } = scorePlanted({ planted, flags: [flag({ kind: 'block', block: 'b' }, 'code'), flag({ kind: 'block', block: 'x' }, 'code')], baselineFlags: [], items: 10 });
    expect(outcomes[0]).toMatchObject({ caught: true, detectors: ['code'] });
    expect(falseAlarms.map((a) => a.item)).toEqual(['l/block:x']);
  });

  it('does not match a flag from another lesson', () => {
    const { outcomes } = scorePlanted({ planted, flags: [flag({ kind: 'quiz', quiz: 'q' }, 'judge', 'other')], baselineFlags: [], items: 10 });
    expect(outcomes[2]!.caught).toBe(false);
  });

  it('reports no rate when nothing was planted or nothing was unplanted', () => {
    expect(scorePlanted({ planted: [], flags: [], baselineFlags: [], items: 0 }).summary).toMatchObject({ catchRate: null, falseAlarmRate: null });
  });
});
