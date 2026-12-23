const OPEN = '\uE000';
const CLOSE = '\uE001';

const escapeHtml = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export function texHtml(tex: string, display: boolean): string {
  const t = escapeHtml(tex);
  return display
    ? `<div class="tex tex-display" data-tex="${t}" data-tex-display>${t}</div>`
    : `<span class="tex" data-tex="${t}">${t}</span>`;
}

const PROTECTED = /(`[^`\n]+`)|\$\$([\s\S]+?)\$\$|\$(?!\s)([^$\n]+?)(?<!\s)\$/g;

export interface MathSpan {
  tex: string;
  display: boolean;
}

/** The math `inlineHtml` hands to KaTeX, found by the same pattern, so a check sees what a learner's browser renders. */
export function mathSpans(md: string): MathSpan[] {
  return [...md.matchAll(PROTECTED)].flatMap((m): MathSpan[] =>
    m[2] !== undefined ? [{ tex: m[2].trim(), display: true }] : m[3] !== undefined ? [{ tex: m[3], display: false }] : [],
  );
}

const safeHref = (url: string) => (/^(https?:\/\/|mailto:|\/|#)/i.test(url) ? url : null);

export function inlineHtml(md: string): string {
  const held: string[] = [];
  const hold = (html: string) => `${OPEN}${held.push(html) - 1}${CLOSE}`;

  const text = md.replace(PROTECTED, (_m, code?: string, display?: string, inline?: string) => {
    if (code) return hold(`<code>${escapeHtml(code.slice(1, -1))}</code>`);
    if (display !== undefined) return hold(texHtml(display.trim(), true));
    return hold(texHtml(inline ?? '', false));
  });

  const html = escapeHtml(text)
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
      const href = safeHref(url.replaceAll('&amp;', '&'));
      return href ? `<a href="${escapeHtml(href)}">${label}</a>` : label;
    })
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

  return html.replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g'), (_m, i: string) => held[Number(i)] ?? '');
}

export function blockHtml(md: string): string {
  const out: string[] = [];
  const fence = /```(\w*)\n([\s\S]*?)```/g;
  let from = 0;
  const paragraphs = (chunk: string) => {
    for (const p of chunk.split(/\n\s*\n/)) {
      const t = p.trim();
      if (t === '') continue;
      const display = /^\$\$([\s\S]+)\$\$$/.exec(t);
      out.push(display ? texHtml(display[1]!.trim(), true) : `<p>${inlineHtml(t)}</p>`);
    }
  };
  for (const m of md.matchAll(fence)) {
    paragraphs(md.slice(from, m.index));
    const lang = m[1] ? ` class="language-${escapeHtml(m[1])}"` : '';
    out.push(`<pre><code${lang}>${escapeHtml(m[2]!.replace(/\n$/, ''))}</code></pre>`);
    from = m.index + m[0].length;
  }
  paragraphs(md.slice(from));
  return out.join('\n');
}
