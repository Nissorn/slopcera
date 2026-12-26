import { describe, expect, it } from 'vitest';
import { scriptedJudge } from '~/ai';
import type { ClaimId, ClaimLabel } from '~/domain';
import mutationsJson from '../../eval/mutations/gradient-descent-primer.json';
import { seedCourses } from '../../seed';
import {
  type Labels,
  type SampleItem,
  agreement,
  batches,
  buildSample,
  effectiveLabel,
  fallbackPrompt,
  fallbackVerdicts,
  formatLabelReport,
  judgeVerdicts,
  labelReport,
  nextToLabel,
  poolFor,
  resolveFallback,
  undoLast,
} from '../../scripts/lib/labelling';
import { MutationFile } from '../../scripts/lib/mutations';

const [course] = seedCourses();
const pool = poolFor(course!, MutationFile.parse(mutationsJson));

describe('the claim pool of a course', () => {
  it('holds mutated claims as planted and real claims that skip them', () => {
    expect(pool.mutated.map((m) => m.claimId).sort()).toEqual(
      ['beta#s0', 'contraction#eq', 'eta#s1', 'idea#s2', 'intro#s1', 'quadratic#s1', 'scaling#eq', 'tradeoff#s1', 'update#eq'].sort(),
    );
    const mutatedIds = new Set(pool.mutated.map((m) => m.id));
    expect(pool.real.some((r) => mutatedIds.has(r.id))).toBe(false);
    expect(pool.mutated.find((m) => m.claimId === 'intro#s1')!.text).toContain('increases fastest');
    expect(pool.mutated.find((m) => m.claimId === 'intro#s1')!.chunks.map((c) => c.id)).toEqual(['ddc9c6f3-p1-c0']);
  });

  it('leaves out uncited sentences and verbatim quoted equations, which the judge never sees', () => {
    const claimIds = pool.real.map((r) => r.claimId);
    expect(claimIds).not.toContain('aside#s0');
    expect(claimIds).not.toContain('start#s0');
    expect(claimIds).not.toContain('rule#eq');
  });
});

describe('the 30-claim sample', () => {
  const sample = buildSample([pool], 9);

  it('is the same every time and mixes real and mutated claims', () => {
    expect(buildSample([pool], 9).map((i) => i.id)).toEqual(sample.map((i) => i.id));
    expect(new Set(sample.map((i) => i.id)).size).toBe(9);
    const mutated = new Set(pool.mutated.map((m) => m.id));
    expect(sample.filter((i) => mutated.has(i.id))).toHaveLength(3);
  });

  it('uses the seed to order and choose', () => {
    expect(buildSample([pool], 9, 99).map((i) => i.id)).not.toEqual(sample.map((i) => i.id));
  });

  it('carries nothing that marks a claim as mutated', () => {
    for (const item of sample) expect(Object.keys(item).sort()).toEqual(['chunks', 'claimId', 'course', 'id', 'lesson', 'text']);
  });

  it('fails loudly when the courses have too few real claims', () => {
    expect(() => buildSample([pool], 30)).toThrow(/needs 21 real claims/);
  });
});

describe('labelling progress', () => {
  const sample = buildSample([pool], 6);
  it('offers the first unlabelled claim and resumes after a quit', () => {
    expect(nextToLabel(sample, {})).toBe(sample[0]);
    expect(nextToLabel(sample, { [sample[0]!.id]: 'supported', [sample[1]!.id]: 'contradicted' })).toBe(sample[2]);
    const all = Object.fromEntries(sample.map((i) => [i.id, 'supported'])) as Labels;
    expect(nextToLabel(sample, all)).toBeUndefined();
  });
  it('goes back one claim', () => {
    const labels: Labels = { [sample[0]!.id]: 'supported', [sample[1]!.id]: 'unsupported' };
    expect(undoLast(sample, labels)).toEqual({ [sample[0]!.id]: 'supported' });
    expect(undoLast(sample, {})).toEqual({});
  });
});

/** Ten claims. Hand labels: five supported, three unsupported, two contradicted. The first three are mutated. */
const ten: SampleItem[] = Array.from({ length: 10 }, (_, i) => ({ id: `c/l/x${i}#s0`, course: 'c', lesson: 'l', claimId: `x${i}#s0`, text: `claim ${i}`, chunks: [] }));
const hand = ['contradicted', 'contradicted', 'unsupported', 'unsupported', 'unsupported', 'supported', 'supported', 'supported', 'supported', 'supported'] as ClaimLabel[];
const labels = Object.fromEntries(ten.map((t, i) => [t.id, hand[i]!])) as Labels;
const mutatedIds = new Set(ten.slice(0, 3).map((t) => t.id));
const verdicts = (model: string, wrong: Record<number, ClaimLabel>) => ({ model, verdicts: Object.fromEntries(ten.map((t, i) => [t.id, wrong[i] ?? hand[i]!])) });

describe('agreement with the hand labels', () => {
  it('counts exact matches, matches on flagged or not, origin and the confusion matrix', () => {
    const a = agreement({ sample: ten, labels, mutatedIds, verdicts: verdicts('m', { 0: 'unsupported', 3: 'supported', 5: 'unsupported' }) });
    expect(a).toMatchObject({ n: 10, agree: 7, rate: 0.7, flagAgree: 8, byOrigin: { mutated: { n: 3, agree: 2 }, real: { n: 7, agree: 5 } } });
    expect(a.confusion.contradicted).toEqual({ supported: 0, unsupported: 1, contradicted: 1 });
    expect(a.confusion.unsupported.supported).toBe(1);
    expect(a.disagreements.map((d) => d.id)).toEqual([ten[0]!.id, ten[3]!.id, ten[5]!.id]);
    expect(a.ci95[0]).toBeLessThan(0.7);
    expect(a.ci95[1]).toBeGreaterThan(0.7);
  });

  it('refuses a sample with an unlabelled claim or a missing verdict', () => {
    const { [ten[4]!.id]: _gone, ...partial } = labels;
    expect(() => agreement({ sample: ten, labels: partial, mutatedIds, verdicts: verdicts('m', {}) })).toThrow(/no hand label/);
    const missing = verdicts('m', {});
    delete missing.verdicts[ten[2]!.id];
    expect(() => agreement({ sample: ten, labels, mutatedIds, verdicts: missing })).toThrow(/no verdict/);
  });

  it('compares two models and says where each is the only one right', () => {
    const r = labelReport({
      sample: ten,
      labels,
      mutatedIds,
      models: { decision2: verdicts('google/d2', { 0: 'unsupported' }), fallback: verdicts('or/glm', { 1: 'supported', 6: 'unsupported' }) },
      date: new Date('2026-12-26T00:00:00Z'),
    });
    expect(r.handCounts).toEqual({ supported: 5, unsupported: 3, contradicted: 2 });
    expect(r.models.decision2.agree).toBe(9);
    expect(r.models.fallback).toMatchObject({ agree: 8 });
    expect(r.pairwise).toEqual({ onlyDecision2: 2, onlyFallback: 1 });
    const text = formatLabelReport(r);
    expect(text).toContain('google/d2');
    expect(text).toContain('9/10 (90%)');
    expect(text).toContain('8/10 (80%)');
  });

  it('still reports Decision 2 when the fallback model gave no verdicts', () => {
    const r = labelReport({
      sample: ten,
      labels,
      mutatedIds,
      models: { decision2: verdicts('google/d2', { 0: 'unsupported' }), fallback: { unavailable: 'the fallback model returned rate-limited' } },
      date: new Date('2026-12-26T00:00:00Z'),
    });
    const text = formatLabelReport(r);
    expect(text).toContain('9/10 (90%)');
    expect(text).toContain('Fallback step: not measured. Reason: the fallback model returned rate-limited');
  });

  it('never calls AI labels hand labels', () => {
    const r = labelReport({ sample: ten, labels, mutatedIds, labeller: 'Some Model', models: { decision2: verdicts('google/d2', { 0: 'unsupported' }), fallback: verdicts('or/glm', {}) } });
    const text = formatLabelReport(r);
    expect(text).toContain('The labels come from Some Model, not from a person.');
    expect(text).toContain('Some Model rejected 3 of the 3 altered claims.');
    expect(text.toLowerCase()).not.toContain('hand label');
  });
});

describe('model verdicts', () => {
  it('turns a supported label below the judge floor into unsupported', () => {
    expect(effectiveLabel('supported', 0.59)).toBe('unsupported');
    expect(effectiveLabel('supported', 0.6)).toBe('supported');
    expect(effectiveLabel('contradicted', 0.1)).toBe('contradicted');
  });

  it('collects the judge verdicts per lesson with the cited chunks', async () => {
    const two: SampleItem[] = [
      { ...ten[0]!, lesson: 'one', id: 'c/one/a#s0', claimId: 'a#s0' },
      { ...ten[1]!, lesson: 'two', id: 'c/two/a#s0', claimId: 'a#s0' },
    ];
    // The same claim id in two lessons must not collide.
    const judge = scriptedJudge({ labels: { ['a#s0' as ClaimId]: { label: 'contradicted', p: 0.9, reason: 'x' } }, blind: {} });
    const out = await judgeVerdicts(judge, two);
    expect(judge.calls).toBe(2);
    expect(out.verdicts).toEqual({ 'c/one/a#s0': 'contradicted', 'c/two/a#s0': 'contradicted' });
  });

  it('reports an unavailable judge instead of inventing verdicts', async () => {
    const judge = scriptedJudge({ labels: {}, blind: {}, outcome: { kind: 'offline', message: 'no' } });
    await expect(judgeVerdicts(judge, ten)).rejects.toThrow(/offline/);
  });
});

describe('the fallback model batches', () => {
  it('sends 30 claims in 3 requests', async () => {
    const thirty = Array.from({ length: 30 }, (_, i) => ({ ...ten[0]!, id: `c/l/y${i}#s0`, claimId: `y${i}#s0`, text: `claim ${i}` }));
    expect(batches(thirty).map((b) => b.length)).toEqual([10, 10, 10]);
    let requests = 0;
    const out = await fallbackVerdicts(async (prompt) => {
      requests++;
      const ids = [...prompt.user[0]!.text.matchAll(/<claim id="(c\d+)">/g)].map((m) => m[1]!);
      return { model: 'or/glm', answer: { verdicts: ids.map((id) => ({ id, label: 'supported' as const })) } };
    }, thirty);
    expect(requests).toBe(3);
    expect(Object.keys(out.verdicts)).toHaveLength(30);
    expect(out.model).toBe('or/glm');
  });

  it('puts every claim and its passages in the prompt, with ids that carry no origin', () => {
    const p = fallbackPrompt([{ ...ten[0]!, chunks: pool.real[0]!.chunks }]);
    const text = p.user[0]!.text;
    expect(text).toContain('<claim id="c0">claim 0</claim>');
    expect(text).toContain(`<chunk id="${pool.real[0]!.chunks[0]!.id}"`);
    expect(text).not.toContain('c/l/');
    expect(p.system).toContain('contradicted');
  });

  it('rejects an answer that skips, repeats or invents a claim', () => {
    const batch = ten.slice(0, 2);
    const v = (id: string) => ({ id, label: 'supported' as const });
    expect(resolveFallback(batch, { verdicts: [v('c1'), v('c0')] })).toEqual({ [ten[0]!.id]: 'supported', [ten[1]!.id]: 'supported' });
    expect(() => resolveFallback(batch, { verdicts: [v('c0')] })).toThrow(/1 verdicts for 2/);
    expect(() => resolveFallback(batch, { verdicts: [v('c0'), v('c0')] })).toThrow(/2 verdicts for 2/);
    expect(() => resolveFallback(batch, { verdicts: [v('c0'), v('c7')] })).toThrow(/no verdict for claim c1/);
  });
});
