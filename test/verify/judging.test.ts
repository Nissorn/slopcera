import { describe, expect, it } from 'vitest';
import { checkLesson } from '~/verify';
import { blocks, check, inputFor, judgeFor, quiz, recording } from './support';

describe('what the judge is asked', () => {
  it('gets every sentence and the quiz in one request, each with only its own block or quiz chunks', async () => {
    const judge = recording(judgeFor());
    await check(undefined, judge);
    expect(judge.requests).toHaveLength(1);
    const [request] = judge.requests;
    expect(request!.lesson).toBe('one');
    expect(request!.claims.map((c) => [c.claimId, c.text, c.chunks.map((k) => k.id)])).toEqual([
      ['intro#s0', 'Gradient descent walks downhill.', ['abcdef12-p1-c0']],
      ['intro#s1', 'It needs a step size.', ['abcdef12-p1-c0']],
    ]);
    expect(request!.quizzes).toEqual([
      expect.objectContaining({ quizItemId: 'q1', stem: 'Which way does it step?', chunks: [expect.objectContaining({ id: 'abcdef12-p1-c0' })] }),
    ]);
    expect(request!.quizzes[0]!.options.map((o) => o.id)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('drops a cite that is not a chunk of the course from what it sends', async () => {
    const judge = recording(judgeFor());
    await check((raw) => (blocks(raw)[0]!.cites = ['abcdef12-p1-c0', 'abcdef12-p9-c9']), judge);
    expect(judge.requests[0]!.claims[0]!.chunks.map((k) => k.id)).toEqual(['abcdef12-p1-c0']);
  });

  it('is asked even when a code check failed, so the creator sees everything at once', async () => {
    const judge = judgeFor();
    const out = await check((raw) => (blocks(raw)[0]!.cites = ['abcdef12-p9-c9']), judge);
    expect(out.verification.codeChecks).toHaveLength(1);
    expect(judge.calls).toBe(1);
  });
});

describe('a sentence with no source passage', () => {
  it('is unsupported at p 1 with no model call when nothing else needs judging', async () => {
    const judge = judgeFor();
    const out = await check(undefined, judge, 'two');
    expect(out.verification.claims).toEqual([
      { claimId: 'note#s0', blockId: 'note', text: 'Momentum helps.', cites: [], label: 'unsupported', p: 1, reason: 'This block cites no source passage.', accepted: null },
    ]);
    expect(judge.calls).toBe(0);
    expect(out.judge).toBeNull();
  });

  it('is unsupported while its cited neighbours are still judged', async () => {
    const judge = recording(judgeFor());
    const out = await check((raw) => {
      blocks(raw).unshift({ id: 'aside', kind: 'prose', cites: [], md: 'Batches help.' });
    }, judge);
    expect(out.verification.claims[0]).toMatchObject({ claimId: 'aside#s0', label: 'unsupported', p: 1 });
    expect(judge.requests[0]!.claims.map((c) => c.claimId)).toEqual(['intro#s0', 'intro#s1']);
  });
});

describe('judged labels', () => {
  it('keeps a contradicted label with a reason written by code', async () => {
    const out = await check(undefined, judgeFor({ labels: { 'intro#s1': { label: 'contradicted', p: 0.9, reason: 'model text that must not be used' } } }));
    expect(out.verification.claims[1]).toMatchObject({ label: 'contradicted', p: 0.9, reason: 'The cited passages contradict this.' });
  });

  it('turns a supported label below p 0.6 into unsupported, naming the label it leaned toward', async () => {
    const out = await check(undefined, judgeFor({ labels: { 'intro#s0': { label: 'supported', p: 0.55, reason: 'x' } } }));
    expect(out.verification.claims[0]).toMatchObject({ label: 'unsupported', p: 0.55, reason: expect.stringMatching(/leaned supported at p=0\.55/) });
  });

  it('keeps a contradicted label below p 0.6, so it still blocks publish instead of becoming acceptable', async () => {
    const out = await check(undefined, judgeFor({ labels: { 'intro#s1': { label: 'contradicted', p: 0.4, reason: 'x' } } }));
    expect(out.verification.claims[1]).toMatchObject({ label: 'contradicted', p: 0.4, reason: 'The cited passages contradict this.' });
  });

  it('keeps a label at exactly p 0.6', async () => {
    const out = await check(undefined, judgeFor({ labels: { 'intro#s0': { label: 'supported', p: 0.6, reason: 'x' } } }));
    expect(out.verification.claims[0]).toMatchObject({ label: 'supported', reason: null });
  });

  it('records a blind answer that differs from the key as a disagreement', async () => {
    const out = await check(undefined, judgeFor({ blind: { q1: 'B' } }));
    expect(out.verification.quizzes).toEqual([{ quizItemId: 'q1', blindAnswer: 'B', agrees: false }]);
  });

  it('records a judge that gave no blind answer as a disagreement', async () => {
    const out = await check(undefined, judgeFor({ blind: { q1: null } }));
    expect(out.verification.quizzes).toEqual([{ quizItemId: 'q1', blindAnswer: null, agrees: false }]);
  });

  it('judges each quiz item of a lesson, in quiz order', async () => {
    const out = await check((raw) => {
      const second = structuredClone(quiz(raw)[0]!);
      second.id = 'q2';
      quiz(raw).push(second);
    }, judgeFor({ blind: { q1: 'A', q2: 'C' } }));
    expect(out.verification.quizzes.map((q) => [q.quizItemId, q.agrees])).toEqual([['q1', true], ['q2', false]]);
  });
});

describe('when the judge cannot answer', () => {
  it.each([
    ['offline', { kind: 'offline', message: 'Saved answers only.' } as const, 'Saved answers only.'],
    ['rate-limited', { kind: 'rate-limited', step: 'judge' } as const, /rate limited/],
    ['invalid', { kind: 'invalid', issues: ['c1: no answer'], modelRef: 'm' } as const, /c1: no answer/],
  ])('reports %s with the code-check failures and no verdicts', async (reason, outcome, message) => {
    const out = await checkLesson(inputFor((raw) => (blocks(raw)[0]!.cites = ['abcdef12-p9-c9'])), judgeFor({ outcome }));
    expect(out).toMatchObject({
      kind: 'judge-unavailable',
      reason,
      message: typeof message === 'string' ? message : expect.stringMatching(message),
      codeChecks: [{ check: 'citation', path: 'blocks.0.cites.0' }],
    });
    expect(out).not.toHaveProperty('verification');
  });
});
