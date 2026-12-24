import { describe, expect, it } from 'vitest';
import { ClaimId, QuizItemId, VerifiedCourse, normalizeSelection } from '~/domain';
import { OFFLINE_MESSAGE, fixtureIngestor, scriptedExplainer, scriptedGenerator, scriptedJudge } from '~/ai';
import { rawCourse } from '../domain/raw-course';

const course = VerifiedCourse.parse(rawCourse());
const claim = (id: string) => ClaimId.parse(id);

describe('scripted fakes', () => {
  it('judge answers as scripted, counts calls, and refuses a claim nobody scripted', async () => {
    const judge = scriptedJudge({
      labels: { [claim('intro#s0')]: 'supported', [claim('intro#s1')]: { label: 'unsupported', p: 0.8, reason: 'not in chunk' } },
      blind: { [QuizItemId.parse('q1')]: 'A' },
    });
    const input = {
      lesson: course.lessons[0]!.slug,
      claims: [claim('intro#s0'), claim('intro#s1')].map((claimId) => ({ claimId, text: 't', chunks: [] })),
      quizzes: [{ quizItemId: QuizItemId.parse('q1'), stem: 's', options: [], chunks: [] }],
    };
    const out = await judge.judgeLesson(input);
    expect(out).toMatchObject({
      kind: 'ok',
      value: {
        claims: [
          { claimId: 'intro#s0', label: 'supported' },
          { claimId: 'intro#s1', label: 'unsupported', p: 0.8, reason: 'not in chunk' },
        ],
        quizzes: [{ quizItemId: 'q1', answer: 'A' }],
      },
    });
    expect(judge.calls).toBe(1);
    await expect(judge.judgeLesson({ ...input, claims: [{ claimId: claim('other#s0'), text: 't', chunks: [] }] })).rejects.toThrow(/other#s0/);
  });

  it('judge can be scripted to report a rate limit', async () => {
    const judge = scriptedJudge({ labels: {}, blind: {}, outcome: { kind: 'rate-limited', step: 'judge' } });
    expect(await judge.judgeLesson({ lesson: course.lessons[0]!.slug, claims: [], quizzes: [] })).toEqual({ kind: 'rate-limited', step: 'judge' });
  });

  it('generator returns the scripted outline, lessons, and quizzes by lesson slug', async () => {
    const [lesson] = course.lessons;
    const gen = scriptedGenerator({ outline: { title: 't', summary: 's', tags: ['x'], lessons: [] }, lessons: { [lesson!.slug]: lesson!.blocks }, quizzes: { [lesson!.slug]: lesson!.quiz } });
    const input = {
      outline: { slug: lesson!.slug, title: 't', prerequisites: [], allowedCites: [] },
      allowedChunks: [],
      macros: {},
      background: 'cs' as const,
      nonce: 'job-1',
    };
    expect(await gen.lesson(input)).toMatchObject({ kind: 'ok', value: lesson!.blocks });
    await expect(gen.lesson({ ...input, outline: { ...input.outline, slug: course.lessons[1]!.slug } })).rejects.toThrow();
    expect(gen.calls).toBe(2);
  });

  it('explainer answers scripted text and is offline for anything else', async () => {
    const explainer = scriptedExplainer({ answers: { residual: { md: 'm', cites: [] } } });
    const base = { lessonRowId: 'l', background: 'cs' as const, lesson: { title: 't', blocks: [] }, chunks: [] };
    expect(await explainer.explain({ ...base, text: normalizeSelection('residual')! })).toMatchObject({ kind: 'ok', value: { md: 'm' } });
    expect(await explainer.explain({ ...base, text: normalizeSelection('other')! })).toEqual({ kind: 'offline', message: OFFLINE_MESSAGE });
  });

  it('ingestor returns the fixture source by sha256, refuses an unknown file, and can be scripted to fail OCR', async () => {
    const ingestor = fixtureIngestor(course.sources);
    const input = { title: 't', url: null, license: 'l', sha256: course.sources[0]!.sha256, pages: [{ page: 1, text: 'Plain text.', flags: [] }] };
    expect(await ingestor.ocr(input)).toMatchObject({ kind: 'ok', value: { id: course.sources[0]!.id } });
    await expect(ingestor.ocr({ ...input, sha256: 'f'.repeat(64) })).rejects.toThrow();
    expect(ingestor.plainText(input)).toMatchObject({ ingest: 'plain-text', chunks: [{ md: 'Plain text.', flags: ['plain-text-fallback'] }] });

    const invalid = { kind: 'invalid', issues: ['pages: missing page 2'], modelRef: 'fake' } as const;
    expect(await fixtureIngestor([], { ocr: invalid }).ocr(input)).toEqual(invalid);
    await expect(fixtureIngestor([], { ocr: new Error('upload failed') }).ocr(input)).rejects.toThrow('upload failed');
  });
});
