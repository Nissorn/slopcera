import { describe, expect, it } from 'vitest';
import { narrationFrom, screenChanges } from '../../skills/slopsera-vid/scripts/lib/narration.mjs';
import { storyboardFrom } from '../../skills/slopsera-vid/scripts/lib/storyboard.mjs';
import type { AgentBlock, AgentLesson, SentenceMark } from '~/agent/lesson';
import { course, lessons, slug } from '../http/learner';
import { mcpOk } from '../http/mcp';

const sentence = (text: string, status: SentenceMark['status'] = 'supported') =>
  ({ claimId: 'p#s0', text, status, cites: [], reason: null }) as unknown as SentenceMark;
const prose = (...sentences: SentenceMark[]) => ({ id: 'p', kind: 'prose', sentences }) as unknown as AgentBlock;
const equation = (latex: string, over: Partial<Extract<AgentBlock, { kind: 'equation' }>> = {}) =>
  ({ id: 'e', kind: 'equation', latex, origin: 'quoted', status: 'verbatim', judged: null, matched: null, acceptedReason: null, cites: [], ...over }) as AgentBlock;
const lessonOf = (...blocks: AgentBlock[]) => ({ course: 'c', version: 1, slug: 'l', title: 'A lesson', blocks }) as unknown as AgentLesson;

describe('the narration filter of the video skill', () => {
  it('keeps supported sentences and passed equations, and reports the rest', () => {
    const n = narrationFrom(
      lessonOf(
        prose(sentence('Kept.'), sentence('Not backed.', 'unsupported'), sentence('Waved through.', 'accepted')),
        equation('a = 1'),
        equation('b = 2', { status: 'unverified', judged: 'supported' }),
        equation('c = 3', { status: 'unverified' }),
        equation('d = 4', { status: 'unverified', judged: 'unsupported', acceptedReason: 'I derived it' }),
        { id: 'k', kind: 'code', lang: 'py', code: 'print(1)', cites: [] } as unknown as AgentBlock,
      ),
    );

    expect(n.lines.map((l) => l.sentence ?? l.equation)).toEqual(['Kept.', 'a = 1', 'b = 2']);
    expect(n.leftOut.map((l) => l.text)).toEqual(['Not backed.', 'Waved through.', 'c = 3', 'd = 4', 'print(1)']);
    expect(n.leftOut.every((l) => l.why.length > 0)).toBe(true);
    expect(JSON.stringify(n.lines)).not.toMatch(/Not backed|Waved through|print/);
  });

  it('reports an equation the renderer cannot draw instead of keeping it', () => {
    const undrawable = [
      '\\mathcal{L} = 0',
      '\\sqrt{x}',
      'a \\\\ b',
      'a & b',
      '50% x',
      '\\left\\{ x \\right\\}',
      '\\left. x \\right|',
      '\\left( x',
      'x \\right)',
      '{\\left( x} \\right)',
      'x^\\left( y \\right)',
      '\\begin{cases} 1 \\end{cases}',
      '\\mathrm{x_1}',
      'x_{1',
    ];
    const n = narrationFrom(lessonOf(...undrawable.map((latex) => equation(latex))));

    expect(n.lines).toEqual([]);
    expect(n.leftOut.map((l) => l.text)).toEqual(undrawable);
    for (const l of n.leftOut) expect(l.why).toMatch(/cannot draw/);
  });

  it('keeps an equation with \\left and \\right around ( ) [ ] |', () => {
    const drawable = ['\\left( x \\right)^2', '\\exp\\left[ -\\left| x \\right| \\right]', '\\frac{1}{\\left (a + b\\right )}'];

    expect(narrationFrom(lessonOf(...drawable.map((latex) => equation(latex)))).lines.map((l) => l.equation)).toEqual(drawable);
  });

  it('leaves out a sentence whose inline math cannot be drawn', () => {
    const n = narrationFrom(lessonOf(prose(sentence('The loss $\\mathcal{L}$ falls.'))));

    expect(n.lines).toEqual([]);
    expect(n.leftOut[0]!.why).toMatch(/cannot draw/);
  });

  it('writes inline math and markdown as words to say, and keeps the sentence as checked', () => {
    const text = 'The **step size** $\\eta > 0$ scales $v_k$ and $x^2$.';
    const [line] = narrationFrom(lessonOf(prose(sentence(text)))).lines;

    expect(line!.sentence).toBe(text);
    expect(line!.say).toBe('The step size eta is greater than 0 scales v sub k and x squared.');
  });

  it('reads an argument without braces as one character, as TeX does', () => {
    const [line] = narrationFrom(lessonOf(prose(sentence('Then $x^ab$ and $\\frac12$.')))).lines;

    expect(line!.say).toBe('Then x to the a b and 1 over 2.');
  });

  it('keeps the raw math in the words to say when it has no safe reading', () => {
    const [line] = narrationFrom(lessonOf(prose(sentence('Here $(a+b) c$ holds.')))).lines;

    expect(line!.say).toBe('Here $(a+b) c$ holds.');
  });

  it.each([
    ['$x(1-x)$', '$x(1-x)$'],
    ['$a(b+c)$', '$a(b+c)$'],
    ['$2(x+1)$', '$2(x+1)$'],
    ['$x_k(1-x_k)$', '$x_k(1-x_k)$'],
    ['$f(x_k)$', 'f of x sub k'],
    ['$f\\left(x\\right)$', 'f of x'],
    ['$x\\left(1-x\\right)$', '$x\\left(1-x\\right)$'],
    ['$x g(x)$', 'x g of x'],
    ['$\\nabla f_i(x)$', 'gradient of f sub i of x'],
    ['$\\ln(x)$', 'natural log of x'],
  ])('says "of" in %s only when the math applies a function', (math, said) => {
    const [line] = narrationFrom(lessonOf(prose(sentence(`Take ${math}.`)))).lines;

    expect(line!.say).toBe(`Take ${said}.`);
  });

  it('reads the lesson that get_lesson returns', async () => {
    const found = await mcpOk('get_lesson', { course: slug, lesson: lessons[0]!.slug });
    const n = narrationFrom(found);

    const report = course.verification.lessons[0]!;
    const supported = report.claims.filter((c) => c.label === 'supported').map((c) => c.text);
    expect(n.lines.flatMap((l) => (l.sentence ? [l.sentence] : []))).toEqual(supported);
    expect(n.lines.some((l) => l.equation)).toBe(true);
    expect(n).toMatchObject({ course: slug, lesson: lessons[0]!.slug, title: lessons[0]!.title });
  });
});

describe('the on-screen text of an edited narration script', () => {
  const lesson = lessonOf(prose(sentence('First.'), sentence('Second.')), equation('a = 1'));
  const script = narrationFrom(lesson);
  const [first, second, third] = script.lines;

  it('may have its words to say rewritten, and lines deleted or moved', () => {
    const lines = [{ ...third!, say: 'a is one' }, { ...first!, say: 'My own words.' }];

    expect(screenChanges({ ...script, lines }, lesson)).toEqual([]);
  });

  it.each([
    ['a rewritten sentence', { lines: [first!, { ...second!, sentence: 'Second, and more.' }, third!] }, ['s02']],
    ['a rewritten equation', { lines: [{ ...third!, equation: 'a = 2' }] }, ['e03']],
    ['a sentence put where an equation was', { lines: [{ id: 'e03', sentence: 'a = 1', say: '' }] }, ['e03']],
    ['a line of the creator\'s own', { lines: [{ id: 's09', sentence: 'Added.', say: '' }] }, ['s09']],
    ['a rewritten title', { title: 'A better lesson' }, ['title']],
  ])('is reported for %s', (_case, edit, changed) => {
    expect(screenChanges({ ...script, ...edit }, lesson)).toEqual(changed);
  });
});

describe('the storyboard built from a narration script', () => {
  const long = `${'A gradient step moves the point against the slope, and '.repeat(8)}it stops there.`;
  const narration = {
    title: 'A lesson',
    lines: [
      { id: 's01', sentence: long, say: long },
      { id: 'e02', equation: 'x = 1', say: '' },
      { id: 's03', sentence: 'The step is $\\eta$.', say: 'The step is eta.' },
    ],
  };
  const sb = storyboardFrom(narration, new Map([['s01', 30], ['s03', 2]]));
  const subtitles = sb.subtitles as { start: number; end: number; text: string }[];

  it('covers the whole audio with scenes that show every line when it is spoken', () => {
    expect(sb.scenes[0]).toMatchObject({ s: 0, type: 'title', title: 'A lesson' });
    sb.scenes.slice(1).forEach((scene, i) => expect(scene.s).toBe(sb.scenes[i]!.e));
    expect(sb.scenes.at(-1)!.e).toBe(sb.duration);
    const cards = sb.scenes.slice(1) as { s: number; e: number; steps: number[]; items: { id: string }[] }[];
    expect(cards.flatMap((c) => c.items.map((item) => item.id))).toEqual(['s01', 'e02', 's03']);
    for (const card of cards) {
      expect(card.steps).toHaveLength(card.items.length);
      for (const step of card.steps) expect(step >= card.s && step < card.e).toBe(true);
    }
  });

  it('splits a long sentence into subtitles that keep every word', () => {
    const cues = subtitles.filter((c) => long.includes(c.text));

    expect(cues.length).toBeGreaterThan(1);
    expect(cues.map((c) => c.text).join(' ')).toBe(long);
    for (const c of subtitles) expect(c.text.length).toBeLessThanOrEqual(140);
    subtitles.slice(1).forEach((c, i) => expect(c.start).toBeGreaterThanOrEqual(subtitles[i]!.end));
  });
});
