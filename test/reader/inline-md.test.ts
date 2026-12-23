import { describe, expect, it } from 'vitest';
import { blockHtml, inlineHtml } from '~/reader';

describe('inlineHtml', () => {
  it('escapes raw HTML so course text cannot inject markup', () => {
    const html = inlineHtml('<img src=x onerror=alert(1)> and <script>x</script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;img');
  });

  it('leaves math as TeX in data-tex, escaped, and does not parse Markdown inside it', () => {
    expect(inlineHtml('Let $a<b *c* _d$ hold')).toBe(
      'Let <span class="tex" data-tex="a&lt;b *c* _d">a&lt;b *c* _d</span> hold',
    );
  });

  it('marks display math', () => {
    expect(inlineHtml('$$x^2$$')).toBe('<div class="tex tex-display" data-tex="x^2" data-tex-display>x^2</div>');
  });

  it('does not treat a dollar amount as math', () => {
    expect(inlineHtml('It costs $5 or $6 today')).not.toContain('data-tex');
  });

  it('renders code, bold, italics, and safe links, and drops unsafe link targets', () => {
    expect(inlineHtml('Use `a*b`, **bold**, *it*')).toBe('Use <code>a*b</code>, <strong>bold</strong>, <em>it</em>');
    expect(inlineHtml('[ok](https://example.com/a?b=1&c=2)')).toBe('<a href="https://example.com/a?b=1&amp;c=2">ok</a>');
    expect(inlineHtml('[bad](javascript:alert)')).toBe('bad');
  });

  it('applies Markdown around math', () => {
    expect(inlineHtml('**the $x$ term**')).toBe('<strong>the <span class="tex" data-tex="x">x</span> term</strong>');
  });
});

describe('blockHtml', () => {
  it('splits paragraphs, keeps display math whole, and shows fenced code as escaped text', () => {
    const html = blockHtml('First.\n\n$$a<b$$\n\n```python\nif a < b:\n    pass\n```');
    expect(html).toContain('<p>First.</p>');
    expect(html).toContain('data-tex="a&lt;b" data-tex-display');
    expect(html).toContain('<pre><code class="language-python">if a &lt; b:\n    pass</code></pre>');
  });
});
