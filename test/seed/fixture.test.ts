import { describe, expect, it } from 'vitest';
import { VerifiedCourse, chunkIndex, splitSentences, summarize } from '~/domain';
import { seedCourse, seedCourses } from '../../seed';

const fixture = seedCourse('gradient-descent-primer');

describe('seed fixture', () => {
  it('parses as a verified course', () => {
    expect(seedCourses().map((c) => c.meta.slug)).toContain('gradient-descent-primer');
    expect(fixture?.meta.slug).toBe('gradient-descent-primer');
  });

  it('covers every block kind the reader renders', () => {
    const kinds = new Set(fixture!.lessons.flatMap((l) => l.blocks.map((b) => b.kind)));
    expect(kinds).toEqual(new Set(['prose', 'equation', 'code']));
    expect(fixture!.lessons.length).toBeGreaterThanOrEqual(3);
  });

  it('has an uncited sentence, an accepted unsupported one, and an unverified equation', () => {
    const counts = summarize(fixture!.verification.lessons);
    expect(counts).toEqual({ supported: 12, unsupported: 2, contradicted: 0, unverifiedEquations: 1, quizDisagreements: 0 });
    const accepted = fixture!.verification.lessons.flatMap((l) => l.claims).filter((c) => c.accepted);
    expect(accepted).toHaveLength(1);
  });

  it('has prerequisites between lessons and a misconception note on every wrong option', () => {
    expect(fixture!.lessons.some((l) => l.prerequisites.length > 0)).toBe(true);
    for (const q of fixture!.lessons.flatMap((l) => l.quiz)) {
      for (const o of q.options) expect(o.misconception === null, `${q.id} ${o.id}`).toBe(o.id === q.correct);
    }
  });

  it('rejects a copy whose prose changed without a matching verdict', () => {
    const copy = structuredClone(fixture!) as unknown as Record<string, any>;
    copy.lessons[0].blocks[0].md += ' One more sentence.';
    expect(VerifiedCourse.safeParse(copy).success).toBe(false);
  });

  it('rejects a copy whose cite points at a chunk that does not exist', () => {
    const copy = structuredClone(fixture!) as unknown as Record<string, any>;
    copy.lessons[0].blocks[0].cites = ['00000000-p1-c0'];
    expect(VerifiedCourse.safeParse(copy).success).toBe(false);
  });

  it('cites only chunks its lesson was allowed to cite', () => {
    for (const l of fixture!.lessons) {
      for (const b of l.blocks) for (const c of b.cites) expect(l.allowedCites, `${l.slug}/${b.id}`).toContain(c);
    }
    expect(chunkIndex(fixture!).size).toBeGreaterThan(0);
  });

  it('agrees with the sentence splitter on every prose block', () => {
    for (const l of fixture!.lessons) {
      const verdicts = new Set(fixture!.verification.lessons.find((v) => v.lesson === l.slug)!.claims.map((c) => c.claimId as string));
      for (const b of l.blocks) if (b.kind === 'prose') for (const s of splitSentences(b.id, b.md)) expect(verdicts.has(s.claimId)).toBe(true);
    }
  });
});
