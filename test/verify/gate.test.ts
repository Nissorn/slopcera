import { describe, expect, it } from 'vitest';
import type { ClaimId, LessonSlug } from '~/domain';
import { type Acceptance, type LessonState, mergeAcceptances, publishGate } from '~/verify';
import { type Checked, type Edit, blocks, check, inputFor, judgeFor, quiz } from './support';

const slug = (s: string) => s as LessonSlug;
const claim = (s: string) => s as ClaimId;
const accept = (claimId: string, text: string, reason = 'Common knowledge'): Acceptance => ({ claimId: claim(claimId), text, reason });

const fresh = (out: Checked, checkedAt = 1_000): LessonState => ({ kind: 'fresh', verification: out.verification, judge: out.judge, checkedAt });

const lessonOne = async (edit?: Edit, judge = judgeFor()) => ({ slug: slug('one'), state: fresh(await check(edit, judge)) });

describe('publishGate', () => {
  it('opens for a clean lesson and returns the report the course is stored with', async () => {
    const gate = publishGate([await lessonOne()]);
    expect(gate).toMatchObject({
      open: true,
      report: { checkedAt: '1970-01-01T00:00:01.000Z', judge: { promptVersion: 'scripted' }, lessons: [{ lesson: 'one', codeChecks: [] }] },
    });
  });

  it('reports the latest check time and the latest judge stamp among the lessons', async () => {
    const early = { slug: slug('one'), state: { ...(await lessonOne()).state, checkedAt: 1_000, judge: { model: 'old', promptVersion: 'judge-v0' } } as LessonState };
    const late = { slug: slug('one'), state: { ...(await lessonOne()).state, checkedAt: 5_000, judge: { model: 'new', promptVersion: 'judge-v1' } } as LessonState };
    const unjudged = { slug: slug('two'), state: { ...(await lessonOne()).state, checkedAt: 9_000, judge: null } as LessonState };
    const gate = publishGate([late, early, unjudged]);
    expect(gate).toMatchObject({ open: true, report: { checkedAt: '1970-01-01T00:00:09.000Z', judge: { model: 'new' } } });
  });

  it.each([['unchecked'], ['stale']] as const)('blocks a lesson that is %s', (kind) => {
    expect(publishGate([{ slug: slug('one'), state: { kind } }])).toEqual({ open: false, blockers: [{ kind, lesson: 'one' }] });
  });

  it('blocks on a code-check failure, naming it', async () => {
    const gate = publishGate([await lessonOne((raw) => (quiz(raw)[0]!.options[2].misconception = null))]);
    expect(gate).toEqual({
      open: false,
      blockers: [{ kind: 'code-check', lesson: 'one', failure: { check: 'quiz', path: 'quiz.0.options.2.misconception', message: 'a wrong option needs a misconception note' } }],
    });
  });

  it('blocks on a contradicted sentence, and on a contradicted equation under its block#eq id', async () => {
    const sentence = await lessonOne(undefined, judgeFor({ labels: { 'intro#s1': 'contradicted' } }));
    expect(publishGate([sentence])).toEqual({ open: false, blockers: [{ kind: 'contradicted', lesson: 'one', claimId: 'intro#s1' }] });

    const derived: Edit = (raw) => Object.assign(blocks(raw)[1]!, { origin: 'derived', latex: 'y = 2x' });
    const equation = await lessonOne(derived, judgeFor({ labels: { 'update#eq': 'contradicted' } }));
    expect(publishGate([equation])).toEqual({ open: false, blockers: [{ kind: 'contradicted', lesson: 'one', claimId: 'update#eq' }] });
  });

  it('blocks on a quiz the blind solver answered differently, with the blind answer', async () => {
    const gate = publishGate([await lessonOne(undefined, judgeFor({ blind: { q1: 'C' } }))]);
    expect(gate).toEqual({ open: false, blockers: [{ kind: 'quiz-disagrees', lesson: 'one', quizItemId: 'q1', blind: 'C' }] });
  });

  it('blocks on an unsupported sentence and an unsupported equation until each is accepted', async () => {
    const derived: Edit = (raw) => Object.assign(blocks(raw)[1]!, { origin: 'derived', latex: 'y = 2x' });
    const checked = await check(derived, judgeFor({ labels: { 'intro#s0': 'unsupported', 'update#eq': 'unsupported' } }));
    const blocked = publishGate([{ slug: slug('one'), state: fresh(checked) }]);
    expect(blocked).toEqual({
      open: false,
      blockers: [
        { kind: 'unsupported', lesson: 'one', claimId: 'intro#s0' },
        { kind: 'unsupported', lesson: 'one', claimId: 'update#eq' },
      ],
    });

    const lesson = inputFor(derived).lesson;
    const merged = mergeAcceptances(
      checked.verification,
      [accept('intro#s0', 'Gradient descent walks downhill.'), accept('update#eq', 'y = 2x', 'Standard identity')],
      lesson,
    );
    const gate = publishGate([{ slug: slug('one'), state: fresh({ ...checked, verification: merged }) }]);
    expect(gate).toMatchObject({
      open: true,
      report: { lessons: [{ claims: [{ accepted: { reason: 'Common knowledge' } }, { accepted: null }], equations: [{ accepted: { reason: 'Standard identity' } }] }] },
    });
  });

  it('lists every lesson that blocks, in lesson order, in one result', async () => {
    const gate = publishGate([
      { slug: slug('one'), state: { kind: 'stale' } },
      await lessonOne(undefined, judgeFor({ blind: { q1: 'B' } })),
      { slug: slug('three'), state: { kind: 'unchecked' } },
    ]);
    expect(gate).toMatchObject({ open: false, blockers: [{ kind: 'stale' }, { kind: 'quiz-disagrees' }, { kind: 'unchecked', lesson: 'three' }] });
  });
});

describe('mergeAcceptances', () => {
  const unsupported = () => check(undefined, judgeFor({ labels: { 'intro#s0': 'unsupported' } }));
  const lesson = () => inputFor().lesson;

  it('accepts an unsupported sentence whose id and text match', async () => {
    const { verification } = await unsupported();
    const merged = mergeAcceptances(verification, [accept('intro#s0', 'Gradient descent walks downhill.', 'Textbook fact')], lesson());
    expect(merged.claims[0]!.accepted).toEqual({ reason: 'Textbook fact' });
    expect(merged.claims[1]!.accepted).toBeNull();
  });

  it('drops an acceptance when the sentence text changed', async () => {
    const { verification } = await unsupported();
    const merged = mergeAcceptances(verification, [accept('intro#s0', 'Gradient descent walks uphill.')], lesson());
    expect(merged.claims[0]!.accepted).toBeNull();
  });

  it('drops an acceptance when the equation changed, matching against the block as it is now', async () => {
    const derived: Edit = (raw) => Object.assign(blocks(raw)[1]!, { origin: 'derived', latex: 'y = 2x' });
    const { verification } = await check(derived, judgeFor({ labels: { 'update#eq': 'unsupported' } }));
    const edited = inputFor((raw) => {
      derived(raw);
      blocks(raw)[1]!.latex = 'y = 3x';
    }).lesson;
    expect(mergeAcceptances(verification, [accept('update#eq', 'y = 2x')], edited).equations[0]!.accepted).toBeNull();
    expect(mergeAcceptances(verification, [accept('update#eq', 'y = 2x')], inputFor(derived).lesson).equations[0]!.accepted).toEqual({ reason: 'Common knowledge' });
  });

  it('ignores an acceptance for a claim that is not unsupported', async () => {
    const { verification } = await check();
    const merged = mergeAcceptances(verification, [accept('intro#s0', 'Gradient descent walks downhill.')], lesson());
    expect(merged.claims.map((c) => c.accepted)).toEqual([null, null]);
  });

  it('never accepts a contradicted sentence', async () => {
    const { verification } = await check(undefined, judgeFor({ labels: { 'intro#s0': 'contradicted' } }));
    const merged = mergeAcceptances(verification, [accept('intro#s0', 'Gradient descent walks downhill.')], lesson());
    expect(merged.claims[0]!.accepted).toBeNull();
  });
});
