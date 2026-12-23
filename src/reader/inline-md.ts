/**
 * Markdown -> HTML for lesson text, chunk text, quiz stems, and notes. Math is NOT rendered:
 * `$x$` -> <span class="tex" data-tex="x">x</span>, `$$x$$` -> <div class="tex tex-display" data-tex="x" data-tex-display>x</div>.
 * The raw TeX stays as text content, so a reader without JavaScript still sees the formula source.
 *
 * Course text comes from models and imports, so it is untrusted: every character is escaped,
 * raw HTML is shown as text, and links keep only http(s), mailto, and site-relative targets.
 * Supported syntax: `code`, **bold**, *italic*, [text](url), paragraphs, and fenced code blocks.
 */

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

/** Code spans and math are cut out first so that neither is parsed as Markdown. Order: code, display math, inline math. */
const PROTECTED = /(`[^`\n]+`)|\$\$([\s\S]+?)\$\$|\$(?!\s)([^$\n]+?)(?<!\s)\$/g;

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

/** Block-level variant for chunk text: paragraphs, fenced code, and display math on its own. Same escaping. */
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
