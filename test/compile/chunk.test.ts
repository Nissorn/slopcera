import { describe, expect, it } from 'vitest';
import { type DocHash, SourceDoc } from '~/domain';
import { chunkDocument } from '~/compile/chunk';

const DOC = 'a1b2c3d4' as DocHash;
const chunk = (md: string, flags: Parameters<typeof chunkDocument>[1][number]['flags'] = []) => chunkDocument(DOC, [{ page: 1, md, flags }]);
const words = (n: number, word = 'word') => Array(n).fill(word).join(' ');

describe('blocks that never split', () => {
  it('keeps a display equation with blank lines inside as one equation chunk', () => {
    const eq = '$$\nL(\\theta) = \\sum_i \\ell_i\n\n  + \\lambda \\lVert\\theta\\rVert^2\n$$';
    const { chunks } = chunk(`Let the loss be\n\n${eq}\n\nwhere lambda is the penalty.`);
    expect(chunks.map((c) => [c.kind, c.md])).toEqual([
      ['text', 'Let the loss be'],
      ['equation', eq],
      ['text', 'where lambda is the penalty.'],
    ]);
  });

  it('makes a one-line $$…$$ and a \\[…\\] display each an equation, even with no blank line before', () => {
    const { chunks } = chunk('Energy is\n$$E = mc^2$$\nand momentum is\n\\[p = mv\\]\nclassically.');
    expect(chunks.map((c) => [c.kind, c.md])).toEqual([
      ['text', 'Energy is'],
      ['equation', '$$E = mc^2$$'],
      ['text', 'and momentum is'],
      ['equation', '\\[p = mv\\]'],
      ['text', 'classically.'],
    ]);
  });

  it('keeps a display that opens mid-paragraph with its blank lines in the same text chunk', () => {
    const md = 'We minimise $$\n\\min_x f(x)\n\n\n\\text{s.t. } g(x) \\le 0\n$$ over the feasible set.';
    expect(chunk(md).chunks.map((c) => c.md)).toEqual([md]);
  });

  it('keeps a LaTeX environment whole, as an equation for math and a table for tabular', () => {
    const align = '\\begin{align}\na &= b \\\\\n\nc &= d\n\\end{align}';
    const tab = '\\begin{tabular}{cc}\nx & y\n\n1 & 2\n\\end{tabular}';
    const nested = '\\begin{itemize}\n\\item one\n\n\\begin{itemize}\n\\item two\n\\end{itemize}\n\n\\item three\n\\end{itemize}';
    const { chunks } = chunk([align, tab, nested].join('\n\n'));
    expect(chunks.map((c) => [c.kind, c.md])).toEqual([['equation', align], ['table', tab], ['text', nested]]);
  });

  it('keeps a Markdown table and an HTML table whole', () => {
    const md = '| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |';
    const html = '<table>\n<tr><td>1</td></tr>\n\n<tr><td>2</td></tr>\n</table>';
    const { chunks } = chunk(`Intro text.\n\n${md}\n\n${html}`);
    expect(chunks.map((c) => c.kind)).toEqual(['text', 'table', 'table']);
    expect(chunks.map((c) => c.md)).toEqual(['Intro text.', md, html]);
  });

  it('keeps fenced code whole, blank lines included, and does not read $$ inside it as math', () => {
    const code = '```python\nx = "$$"\n\n\ndef f():\n    return 1\n```';
    const { chunks } = chunk(`Run this:\n\n${code}\n\nThen read the result.`);
    expect(chunks.map((c) => [c.kind, c.md])).toEqual([['text', 'Run this:'], ['code', code], ['text', 'Then read the result.']]);
  });

  it('marks a "Figure 3:" paragraph as a caption', () => {
    const { chunks } = chunk('Figure 3: Loss against steps.\n\nThe curve flattens.');
    expect(chunks.map((c) => c.kind)).toEqual(['caption', 'text']);
  });

  it('keeps the rest of the page together after a stray $$, so text is never cut inside possible math', () => {
    const md = 'The cost is $$5 each.\n\nSecond paragraph.';
    expect(chunk(md).chunks.map((c) => c.md)).toEqual([md]);
  });
});

describe('merging text', () => {
  const para = (n: number) => words(n, 'alpha'); // about 6 chars a word, so n words are n * 6 / 4 tokens

  it('merges short paragraphs until a chunk reaches 150 tokens', () => {
    const paragraphs = Array.from({ length: 10 }, (_, i) => `P${i} ${para(25)}`); // ~40 tokens each
    const { chunks } = chunk(paragraphs.join('\n\n'));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks.slice(0, -1)) {
      expect(Math.ceil(c.md.length / 4)).toBeGreaterThanOrEqual(150);
      expect(Math.ceil(c.md.length / 4)).toBeLessThanOrEqual(400);
    }
    expect(chunks.map((c) => c.md).join('\n\n')).toBe(paragraphs.join('\n\n'));
  });

  it('never goes over 400 tokens by merging', () => {
    const { chunks } = chunk([para(80), para(80), para(80)].join('\n\n')); // ~120 tokens each
    for (const c of chunks) expect(Math.ceil(c.md.length / 4)).toBeLessThanOrEqual(400);
    expect(chunks).toHaveLength(2);
  });

  it('leaves one oversized paragraph whole', () => {
    expect(chunk(para(1000)).chunks).toHaveLength(1);
  });

  it('does not merge text across an equation', () => {
    expect(chunk('Short before.\n\n$$x$$\n\nShort after.').chunks.map((c) => c.kind)).toEqual(['text', 'equation', 'text']);
  });
});

describe('ids, flags, macros', () => {
  it('numbers chunks from 0 on each page with stable ids that SourceDoc accepts', () => {
    const pages = [
      { page: 1, md: 'One.\n\n$$a$$\n\nTwo.', flags: [] },
      { page: 2, md: 'Three.', flags: [] },
    ];
    const first = chunkDocument(DOC, pages);
    expect(first.chunks.map((c) => c.id)).toEqual(['a1b2c3d4-p1-c0', 'a1b2c3d4-p1-c1', 'a1b2c3d4-p1-c2', 'a1b2c3d4-p2-c0']);
    expect(chunkDocument(DOC, pages)).toEqual(first);
    const doc = {
      id: DOC, title: 't', url: null, sha256: `${DOC}${'0'.repeat(56)}`, pageCount: 2, license: 'l', macros: first.macros, ingest: 'gemini', chunks: first.chunks,
    };
    expect(SourceDoc.safeParse(doc).success).toBe(true);
  });

  it('copies the page flags onto every chunk of that page only', () => {
    const { chunks } = chunkDocument(DOC, [
      { page: 1, md: 'A.\n\n$$a$$\n\nB.', flags: ['injection-pattern', 'hidden-text'] },
      { page: 2, md: 'C.', flags: [] },
    ]);
    expect(chunks.map((c) => c.flags)).toEqual([['injection-pattern', 'hidden-text'], ['injection-pattern', 'hidden-text'], ['injection-pattern', 'hidden-text'], []]);
  });

  it('produces no chunk for a blank page', () => {
    expect(chunk('  \n\n \n').chunks).toEqual([]);
  });

  it('collects \\newcommand, \\renewcommand, \\def, and \\DeclareMathOperator, a later one winning', () => {
    const { macros } = chunkDocument(DOC, [
      { page: 1, md: '\\newcommand{\\R}{\\mathbb{R}}\n\\newcommand\\norm[1]{\\left\\lVert #1 \\right\\rVert}\n\\def\\eps{\\varepsilon}', flags: [] },
      { page: 2, md: 'Text.\n\n\\renewcommand{\\R}{\\mathbf{R}}\n\\DeclareMathOperator*{\\argmin}{arg\\,min}\n\\def\\pair#1#2{(#1, #2)}', flags: [] },
    ]);
    expect(macros).toEqual({
      '\\R': '\\mathbf{R}',
      '\\norm': '\\left\\lVert #1 \\right\\rVert',
      '\\eps': '\\varepsilon',
      '\\argmin': '\\operatorname*{arg\\,min}',
      '\\pair': '(#1, #2)',
    });
  });

  it('ignores macro definitions inside a code fence', () => {
    expect(chunk('```latex\n\\newcommand{\\X}{x}\n```').macros).toEqual({});
  });
});
