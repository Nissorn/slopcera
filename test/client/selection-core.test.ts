import { describe, expect, it } from 'vitest';
import { MAX_SELECTION } from '~/domain/study';
import { type Place, type SelectionFacts, classifySelection, savedQuote } from '~/client/study/selection-core';

const nowhere: Place = { block: null, quiz: null, claim: null, equationBlock: false, tex: null };
const inProse = (block: string, claim: string | null = null): Place => ({ ...nowhere, block, claim });
const inEquation = (block: string, tex: string | null): Place => ({ ...nowhere, block, equationBlock: true, tex });
const inQuiz = (quiz: string): Place => ({ ...nowhere, quiz });

const facts = (start: Place, end: Place, text: string, withinTex: SelectionFacts['withinTex'] = null): SelectionFacts => ({ start, end, text, withinTex });
const ok = (f: SelectionFacts) => {
  const r = classifySelection(f);
  if (r.kind !== 'ok') throw new Error(`expected ok, got ${r.kind}`);
  return r.value;
};

describe('classifySelection', () => {
  it('anchors a phrase inside one sentence to its block and flags that sentence', () => {
    const r = ok(facts(inProse('intro', 'intro#s0'), inProse('intro', 'intro#s0'), '  step   size '));
    expect(r.anchor).toEqual({ kind: 'block', block: 'intro' });
    expect(r.text).toBe('step size');
    expect(r.latex).toBe(false);
    expect(r.flagTarget).toEqual({ kind: 'sentence', claim: 'intro#s0' });
  });

  it('flags the block when the selection spans two sentences of one block', () => {
    const r = ok(facts(inProse('intro', 'intro#s0'), inProse('intro', 'intro#s1'), 'one. two.'));
    expect(r.flagTarget).toEqual({ kind: 'block', block: 'intro' });
  });

  it('has no anchor when the selection crosses two blocks', () => {
    expect(classifySelection(facts(inProse('intro'), inProse('update'), 'a b')).kind).toBe('none');
  });

  it('has no anchor for text outside any block or quiz item', () => {
    expect(classifySelection(facts(nowhere, nowhere, 'Prerequisite')).kind).toBe('none');
  });

  it('has no anchor when the selection runs from a block into a quiz item', () => {
    expect(classifySelection(facts(inProse('intro'), inQuiz('q1'), 'a b')).kind).toBe('none');
  });

  it('gives the LaTeX source of an equation block, not the glyphs KaTeX drew', () => {
    const latex = 'x_{k+1} = x_k - \\eta \\nabla f(x_k)';
    const r = ok(facts(inEquation('update', latex), inEquation('update', latex), 'x k + 1 = x k − η ∇ f ( x k )'));
    expect(r.text).toBe(latex);
    expect(r.latex).toBe(true);
    expect(r.anchor).toEqual({ kind: 'block', block: 'update' });
    expect(r.flagTarget).toEqual({ kind: 'equation', block: 'update' });
  });

  it('takes the equation source when a triple click ends in the equation footer', () => {
    const latex = 'a = b';
    const r = ok(facts(inEquation('update', latex), inEquation('update', null), 'a = b Verbatim'));
    expect(r.text).toBe(latex);
  });

  it('has no anchor for the footer of an equation block alone', () => {
    expect(classifySelection(facts(inEquation('update', null), inEquation('update', null), 'Verbatim · page 2')).kind).toBe('none');
  });

  it('wraps an inline formula selected on its own in dollar signs', () => {
    const r = ok(facts(inProse('step', 'step#s0'), inProse('step', 'step#s0'), '', { latex: '\\eta > 0', display: false }));
    expect(r.text).toBe('$\\eta > 0$');
    expect(r.latex).toBe(false);
    expect(r.flagTarget).toEqual({ kind: 'sentence', claim: 'step#s0' });
  });

  it('gives a display formula inside prose as bare LaTeX', () => {
    const r = ok(facts(inProse('step'), inProse('step'), '', { latex: 'a^2', display: true }));
    expect(r.text).toBe('a^2');
    expect(r.latex).toBe(true);
  });

  it('keeps formulas as $source$ inside a longer selection', () => {
    const r = ok(facts(inProse('step', 'step#s0'), inProse('step', 'step#s0'), 'The number $\\eta > 0$ is the step size'));
    expect(r.text).toBe('The number $\\eta > 0$ is the step size');
  });

  it('anchors a quiz stem or option to its item and flags the item', () => {
    const r = ok(facts(inQuiz('q1'), inQuiz('q1'), 'Which way does it step?'));
    expect(r.anchor).toEqual({ kind: 'quiz', item: 'q1' });
    expect(r.flagTarget).toEqual({ kind: 'quiz', item: 'q1' });
  });

  it('refuses a selection across two quiz items', () => {
    expect(classifySelection(facts(inQuiz('q1'), inQuiz('q2'), 'a b')).kind).toBe('none');
  });

  it('reports a selection over the limit as too long, and a blank one as nothing', () => {
    const p = inProse('intro');
    expect(classifySelection(facts(p, p, 'x'.repeat(MAX_SELECTION + 1))).kind).toBe('too-long');
    expect(classifySelection(facts(p, p, 'x'.repeat(MAX_SELECTION))).kind).toBe('ok');
    expect(classifySelection(facts(p, p, ' \n ')).kind).toBe('none');
  });
});

describe('savedQuote', () => {
  it('marks a whole equation as math so it renders later', () => {
    expect(savedQuote({ text: 'a = b', latex: true })).toBe('$a = b$');
  });

  it('leaves text alone', () => {
    expect(savedQuote({ text: 'step size', latex: false })).toBe('step size');
  });

  it('stays within the stored limit', () => {
    const long = 'x'.repeat(MAX_SELECTION);
    expect(savedQuote({ text: long, latex: true })).toHaveLength(MAX_SELECTION);
  });
});
