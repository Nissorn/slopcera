import { blockHtml, inlineHtml, texHtml } from '~/reader/inline-md';
import { renderMath } from '../math';
import { asParent, el } from './dom';

/** Markdown from the server or a provider, through the one Markdown path. It escapes HTML first. */
export function markdown(md: string, className = 'study-md'): HTMLDivElement {
  const node = el('div', { class: className });
  node.innerHTML = blockHtml(md);
  void renderMath(asParent(node));
  return node;
}

/** A short inline span of Markdown, such as a quoted selection. */
export function inlineMarkdown(md: string, className: string): HTMLElement {
  const node = el('span', { class: className });
  node.innerHTML = inlineHtml(md);
  void renderMath(asParent(node));
  return node;
}

/** The text of a selection. A whole equation is shown as display math. */
export function quoted(text: string, latex: boolean): HTMLElement {
  if (!latex) return inlineMarkdown(text, 'ex-quote');
  const node = el('span', { class: 'ex-quote' });
  node.innerHTML = texHtml(text, true);
  void renderMath(asParent(node));
  return node;
}

/**
 * A citation that opens the page's own Sources popover for the chunk. Without that popover (a
 * saved note from an older version) it is a plain label, because a button would do nothing.
 */
export function citeChip(chunkId: string, page?: number): HTMLElement {
  const popover = document.getElementById(`src-${chunkId}`);
  const n = page ?? Number(popover?.dataset.page);
  const label = Number.isFinite(n) ? `p. ${n}` : 'Source';
  if (!popover) return el('span', { class: 'cite cite-gone', title: 'This source is not in this version of the lesson' }, label);
  return el('button', { class: 'cite', type: 'button', popovertarget: popover.id, 'aria-label': `Source, ${label.replace('p.', 'page')}` }, label);
}
