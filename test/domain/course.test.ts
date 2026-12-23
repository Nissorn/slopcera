import { describe, expect, it } from 'vitest';
import { DraftCourse, VerifiedCourse, sentenceStatus, summarize, withCounts, ClaimVerdict, chunkIndex } from '~/domain';
import { type RawCourse, rawCourse } from './raw-course';

/** Parses a course after `edit` breaks one rule, and returns the issue paths. */
function issuePaths(edit: (c: RawCourse) => void, schema: typeof DraftCourse | typeof VerifiedCourse = VerifiedCourse): string[] {
  const c = rawCourse();
  edit(c);
  const r = schema.safeParse(c);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
}

describe('DraftCourse structure', () => {
  it('accepts a valid course and defaults optional fields', () => {
    const { verification: _v, ...draft } = rawCourse();
    const parsed = DraftCourse.parse(draft);
    expect(parsed.lessons[0]!.prerequisites).toEqual([]);
    expect(parsed.lessons[1]!.quiz).toEqual([]);
  });

  it('rejects a prerequisite that is not an earlier lesson', () => {
    expect(issuePaths((c) => (c.lessons[0]!.prerequisites = ['two'] as never), DraftCourse)).toContain('lessons.0.prerequisites.0');
  });

  it('rejects a misconception that links to a missing block', () => {
    const paths = issuePaths((c) => (c.lessons[0]!.quiz[0]!.options[1]!.misconception!.block = 'nowhere'));
    expect(paths).toContain('lessons.0.quiz.0.options.1.misconception.block');
  });

  it('rejects a quiz with three options', () => {
    expect(issuePaths((c) => c.lessons[0]!.quiz[0]!.options.pop())).toContain('lessons.0.quiz.0.options');
  });

  it('rejects options out of A..D order', () => {
    expect(issuePaths((c) => (c.lessons[0]!.quiz[0]!.options[1]!.id = 'C'))).toContain('lessons.0.quiz.0.options.1.id');
  });

  it('rejects duplicate block ids', () => {
    expect(issuePaths((c) => (c.lessons[0]!.blocks[1]!.id = 'intro'))).toContain('lessons.0.blocks.1.id');
  });

  it('rejects a chunk whose id does not follow its doc, page and ordinal', () => {
    expect(issuePaths((c) => (c.sources[0]!.chunks[0]!.id = 'abcdef12-p1-c9'))).toContain('sources.0.chunks.0.id');
    expect(issuePaths((c) => (c.sources[0]!.chunks[0]!.page = 9))).toContain('sources.0.chunks.0.page');
  });

  it('rejects a doc id that is not the sha256 prefix', () => {
    expect(issuePaths((c) => (c.sources[0]!.sha256 = '1'.repeat(64)))).toContain('sources.0.id');
  });

  it('leaves unresolved citations to the slop check', () => {
    const { verification: _v, ...draft } = rawCourse();
    draft.lessons[0]!.blocks[0]!.cites = ['abcdef12-p9-c9'];
    expect(DraftCourse.safeParse(draft).success).toBe(true);
  });
});

describe('VerifiedCourse cross-checks', () => {
  it('accepts a consistent course', () => {
    expect(VerifiedCourse.safeParse(rawCourse()).success).toBe(true);
  });

  it('rejects a claim list that disagrees with the sentence splitter', () => {
    expect(issuePaths((c) => c.verification.lessons[0]!.claims.pop())).toContain('verification.lessons.0.claims');
    expect(issuePaths((c) => (c.verification.lessons[0]!.claims[1]!.text = 'Edited.'))).toContain('verification.lessons.0.claims.1.text');
  });

  it('rejects a cite that is not a source chunk', () => {
    expect(issuePaths((c) => (c.lessons[0]!.blocks[0]!.cites = ['abcdef12-p9-c9']))).toContain('lessons.0.blocks.0.cites.0');
  });

  it('rejects a contradicted claim', () => {
    expect(issuePaths((c) => (c.verification.lessons[0]!.claims[0]!.label = 'contradicted' as never))).toContain('verification.lessons.0.claims.0.label');
  });

  it('rejects a missing equation or quiz verdict', () => {
    expect(issuePaths((c) => (c.verification.lessons[0]!.equations = []))).toContain('verification.lessons.0.equations');
    expect(issuePaths((c) => (c.verification.lessons[0]!.quizzes = []))).toContain('verification.lessons.0.quizzes');
  });

  it('rejects reordered lesson reports', () => {
    expect(issuePaths((c) => c.verification.lessons.reverse())).toContain('verification.lessons');
  });
});

describe('verification counts', () => {
  it('derives counts from verdicts, counting accepted unsupported claims as unsupported', () => {
    const report = VerifiedCourse.parse(rawCourse()).verification;
    report.lessons[1]!.claims[0]!.accepted = { reason: 'Common knowledge.' };
    report.lessons[0]!.equations[0]!.status = 'unverified';
    report.lessons[0]!.quizzes[0]!.agrees = false;
    expect(withCounts(report).counts).toEqual({ supported: 2, unsupported: 1, contradicted: 0, unverifiedEquations: 1, quizDisagreements: 1 });
    expect(summarize([report.lessons[1]!]).unsupported).toBe(1);
  });

  it('maps verdicts to display statuses and refuses a contradicted one', () => {
    const base = { claimId: 'a#s0', blockId: 'a', text: 't', cites: [], p: 1, reason: null };
    const v = (label: string, accepted?: object) => ClaimVerdict.parse({ ...base, label, accepted });
    expect(sentenceStatus(v('supported'))).toBe('supported');
    expect(sentenceStatus(v('unsupported'))).toBe('unsupported');
    expect(sentenceStatus(v('unsupported', { reason: 'ok' }))).toBe('accepted');
    expect(() => sentenceStatus(v('contradicted'))).toThrow();
  });
});

describe('chunkIndex', () => {
  it('finds a chunk and its doc by id', () => {
    const course = VerifiedCourse.parse(rawCourse());
    const hit = [...chunkIndex(course).values()].find((e) => e.chunk.page === 2);
    expect(hit?.doc.title).toBe('Primer');
    expect(chunkIndex(course).size).toBe(2);
  });
});
