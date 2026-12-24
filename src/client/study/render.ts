import { blockHtml, inlineHtml, texHtml } from '~/reader/inline-md';
import { renderMath } from '../math';
import { asParent, el } from './dom';

export function markdown(md: string, className = 'study-md'): HTMLDivElement {
  const node = el('div', { class: className });
  node.innerHTML = blockHtml(md);
  void renderMath(asParent(node));
  return node;
}

export function inlineMarkdown(md: string, className: string): HTMLElement {
  const node = el('span', { class: className });
  node.innerHTML = inlineHtml(md);
  void renderMath(asParent(node));
  return node;
}

export function quoted(text: string, latex: boolean): HTMLElement {
  if (!latex) return inlineMarkdown(text, 'ex-quote');
  const node = el('span', { class: 'ex-quote' });
  node.innerHTML = texHtml(text, true);
  void renderMath(asParent(node));
  return node;
}

export function citeChip(chunkId: string, page?: number): HTMLElement {
  const popover = document.getElementById(`src-${chunkId}`);
  const n = page ?? Number(popover?.dataset.page);
  const label = Number.isFinite(n) ? `p. ${n}` : 'Source';
  if (!popover) return el('span', { class: 'cite cite-gone', title: 'This source is not in this version of the lesson' }, label);
  return el('button', { class: 'cite', type: 'button', popovertarget: popover.id, 'aria-label': `Source, ${label.replace('p.', 'page')}` }, label);
}
