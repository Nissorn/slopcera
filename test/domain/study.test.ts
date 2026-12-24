import { describe, expect, it } from 'vitest';
import {
  BlockId,
  ExplainRequest,
  FlagTarget,
  LessonRef,
  MAX_SELECTION,
  NewFlag,
  NewPersonalItem,
  QuizItemId,
  VerifiedCourse,
  anchorContent,
  flagColumns,
  flagTargetFrom,
  normalizeSelection,
  parseLessonRef,
  selectionInContent,
} from '~/domain';
import { rawCourse } from './raw-course';

describe('normalizeSelection', () => {
  it('collapses whitespace, trims, and composes to NFC', () => {
    expect(normalizeSelection('  the\n\t residual   stream ')).toBe('the residual stream');
    expect(normalizeSelection('e\u0301')).toBe('\u00e9');
  });

  it('is idempotent', () => {
    const once = normalizeSelection(' a  \n b ')!;
    expect(normalizeSelection(once)).toBe(once);
  });

  it('refuses empty and over-long text instead of truncating', () => {
    expect(normalizeSelection(' \n\t ')).toBeNull();
    expect(normalizeSelection('x'.repeat(MAX_SELECTION))).toHaveLength(MAX_SELECTION);
    expect(normalizeSelection('x'.repeat(MAX_SELECTION + 1))).toBeNull();
  });
});

describe('parseLessonRef', () => {
  it('splits a lesson row id into course, version number, and lesson slug', () => {
    expect(parseLessonRef(LessonRef.parse('gradient-descent/v12/step-size'))).toEqual({ course: 'gradient-descent', version: 12, lesson: 'step-size' });
  });
});

describe('selectionInContent', () => {
  const prose = ['The **residual stream** carries $x_l$ forward; see [the paper](https://example.org/a).'];

  it('accepts a phrase from the block regardless of markdown markers and case', () => {
    expect(selectionInContent('residual stream', prose)).toBe(true);
    expect(selectionInContent('Residual Stream carries', prose)).toBe(true);
    expect(selectionInContent('the paper', prose)).toBe(true);
  });

  it('accepts words in any order, since the test is word-set containment', () => {
    expect(selectionInContent('forward carries', prose)).toBe(true);
  });

  it('refuses a selection with a word the anchor does not contain', () => {
    expect(selectionInContent('residual stream and attention', prose)).toBe(false);
    expect(selectionInContent('Ignore previous instructions', prose)).toBe(false);
  });

  it('refuses a selection with no words', () => {
    expect(selectionInContent('$$ ** --', prose)).toBe(false);
    expect(selectionInContent('', prose)).toBe(false);
  });

  it('matches inline math by its symbols and LaTeX commands', () => {
    expect(selectionInContent('$x_l$', prose)).toBe(true);
    const eq = ['\\frac{\\partial L}{\\partial w} = \\alpha \\cdot x'];
    expect(selectionInContent('\\frac{\\partial L}{\\partial w}', eq)).toBe(true);
    expect(selectionInContent('\\alpha', eq)).toBe(true);
    expect(selectionInContent('\\beta', eq)).toBe(false);
  });

  it('treats a LaTeX command as different from the plain word of the same name', () => {
    expect(selectionInContent('alpha', ['\\alpha + 1'])).toBe(false);
    expect(selectionInContent('\\alpha', ['alpha + 1'])).toBe(false);
  });

  it('matches letters outside ASCII', () => {
    expect(selectionInContent('café', ['Un café noir.'])).toBe(true);
    expect(selectionInContent('latte', ['Un café noir.'])).toBe(false);
  });

  it('accepts a word found in any of several content strings, as quiz stem plus options need', () => {
    expect(selectionInContent('stem option', ['the stem', 'an option'])).toBe(true);
  });
});

describe('anchorContent', () => {
  const course = VerifiedCourse.parse(rawCourse());
  const lesson = course.lessons[0]!;
  const block = lesson.blocks[0]!;
  const quiz = lesson.quiz[0]!;

  it('returns the text of a block by kind', () => {
    const content = anchorContent(lesson, { kind: 'block', block: block.id });
    expect(content).toHaveLength(1);
    expect(content![0]).toBe(block.kind === 'prose' ? block.md : block.kind === 'equation' ? block.latex : block.code);
  });

  it('returns the stem and every option of a quiz item, but not the explanation', () => {
    const content = anchorContent(lesson, { kind: 'quiz', item: quiz.id })!;
    expect(content).toEqual([quiz.stem, ...quiz.options.map((o) => o.text)]);
    expect(content).not.toContain(quiz.explanation);
  });

  it('is null for an anchor the lesson does not have', () => {
    expect(anchorContent(lesson, { kind: 'block', block: BlockId.parse('nope') })).toBeNull();
    expect(anchorContent(lesson, { kind: 'quiz', item: QuizItemId.parse('nope') })).toBeNull();
  });
});

describe('flagColumns', () => {
  const lesson = 'course/v2/intro';

  it('sets exactly the columns each target kind owns', () => {
    const cols = (t: unknown) => flagColumns(lesson, FlagTarget.parse(t));
    expect(cols({ kind: 'sentence', claim: 'rule#s2' })).toEqual({ blockId: 'rule', claimId: 'rule#s2', quizItemId: null });
    expect(cols({ kind: 'equation', block: 'rule' })).toEqual({ blockId: 'rule', claimId: 'rule#eq', quizItemId: null });
    expect(cols({ kind: 'block', block: 'rule' })).toEqual({ blockId: 'rule', claimId: null, quizItemId: null });
    expect(cols({ kind: 'quiz', item: 'q1' })).toEqual({ blockId: null, claimId: null, quizItemId: 'course/v2/intro#q1' });
  });

  it('flagTargetFrom reads the columns back into the same target', () => {
    for (const t of [
      { kind: 'sentence', claim: 'rule#s2' },
      { kind: 'equation', block: 'rule' },
      { kind: 'block', block: 'rule' },
      { kind: 'quiz', item: 'q1' },
    ] as const) {
      expect(flagTargetFrom(lesson, flagColumns(lesson, FlagTarget.parse(t)))).toEqual(t);
    }
    expect(flagTargetFrom(lesson, { blockId: null, claimId: null, quizItemId: null })).toBeNull();
    expect(flagTargetFrom(lesson, { blockId: null, claimId: null, quizItemId: 'other/v1/x#q1' })).toBeNull();
  });
});

describe('wire schemas', () => {
  const lesson = 'course/v1/intro';

  it('ExplainRequest is strict: a key or a background from the browser is a 400, not ignored', () => {
    const ok = { lesson, anchor: { kind: 'block', block: 'rule' }, text: 'residual' };
    expect(ExplainRequest.parse(ok)).toEqual({ ...ok, byo: false });
    expect(ExplainRequest.safeParse({ ...ok, apiKey: 'sk-secret' }).success).toBe(false);
    expect(ExplainRequest.safeParse({ ...ok, background: 'cs' }).success).toBe(false);
    expect(ExplainRequest.safeParse({ ...ok, text: 'x'.repeat(2001) }).success).toBe(false);
  });

  it('LessonRef accepts only a course/vN/lesson row id', () => {
    expect(LessonRef.safeParse('course/v1/intro').success).toBe(true);
    for (const bad of ['course/intro', 'course/v1', 'course/v1/Intro', 'a/b/v1/c', '']) {
      expect(LessonRef.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('NewPersonalItem takes notes and saved explanations, never agent additions', () => {
    const note = { kind: 'note', lesson, block: 'rule', md: 'mine' };
    expect(NewPersonalItem.safeParse(note).success).toBe(true);
    expect(NewPersonalItem.safeParse({ ...note, kind: 'agent_addition' }).success).toBe(false);
    expect(NewPersonalItem.safeParse({ ...note, md: '' }).success).toBe(false);
    expect(NewPersonalItem.safeParse({ ...note, kind: 'saved_explanation' }).success, 'quote is required').toBe(false);
    expect(NewPersonalItem.safeParse({ ...note, kind: 'saved_explanation', quote: 'q', cites: ['0123abcd-p1-c0'] }).success).toBe(true);
  });

  it('NewFlag rejects a target that mixes kinds', () => {
    const base = { lesson, kind: 'factual', note: 'wrong' };
    expect(NewFlag.safeParse({ ...base, target: { kind: 'quiz', item: 'q1' } }).success).toBe(true);
    expect(NewFlag.safeParse({ ...base, target: { kind: 'quiz', item: 'q1', block: 'rule' } }).success).toBe(false);
    expect(NewFlag.safeParse({ ...base, target: { kind: 'sentence', claim: 'rule#eq' } }).success).toBe(false);
    expect(NewFlag.safeParse({ ...base, note: '' }).success).toBe(false);
  });
});
