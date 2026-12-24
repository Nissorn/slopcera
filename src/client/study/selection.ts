import { type Classified, type Place, classifySelection } from './selection-core';

/** What the learner selected, with the element a panel opens after. */
export interface StudyAnchor extends Classified {
  insertAfter: Element;
}

export type AnchorResult = { kind: 'ok'; anchor: StudyAnchor } | { kind: 'too-long' };

/** Our own UI and the page chrome that must not count as lesson text. */
const CHROME = 'button.cite, .accepted-note, .eq-foot, .code-h, .qn, .letter, .feedback, .mine, .explain, .study-bar, input, .sr';
const OWN_UI = '.mine, .explain, .study-bar, dialog, .study-compose';
const BREAKS = new Set(['P', 'DIV', 'SECTION', 'LEGEND', 'LABEL', 'LI', 'BR', 'PRE', 'FIELDSET']);

const elementOf = (n: Node): Element | null => (n instanceof Element ? n : n.parentElement);

function prevText(from: Node): Node | null {
  const root = document.querySelector('main') ?? document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  walker.currentNode = from;
  return walker.previousNode();
}

/** The node a boundary points at. A selection that ends at offset 0 ends in the text before it. */
function boundaryNode(range: Range, which: 'start' | 'end'): Node {
  const container = which === 'start' ? range.startContainer : range.endContainer;
  const offset = which === 'start' ? range.startOffset : range.endOffset;
  if (which === 'start') return container instanceof Element ? (container.childNodes[offset] ?? container) : container;
  if (offset === 0) return prevText(container) ?? container;
  return container instanceof Element ? (container.childNodes[offset - 1] ?? container) : container;
}

function placeOf(node: Node): Place | null {
  const e = elementOf(node);
  if (!e || e.closest(OWN_UI)) return null;
  const quizPart = e.closest('.stem, .otext');
  const quizItem = quizPart?.closest<HTMLElement>('[data-quiz-item]') ?? null;
  const tex = e.closest<HTMLElement>('.tex');
  return {
    block: e.closest<HTMLElement>('section.block[data-block]')?.dataset.block ?? null,
    quiz: quizItem?.dataset.quizItem ?? null,
    claim: e.closest<HTMLElement>('[data-claim]')?.dataset.claim ?? null,
    equationBlock: e.closest('.block-equation') !== null,
    tex: tex?.dataset.tex ?? null,
  };
}

/** Text of a cloned selection with each formula as its LaTeX source and our own chrome left out. */
function selectedText(range: Range): string {
  const frag = range.cloneContents();
  frag.querySelectorAll(CHROME).forEach((n) => n.remove());
  const out: string[] = [];
  const walk = (node: Node) => {
    if (node instanceof Text) return void out.push(node.data);
    if (!(node instanceof Element)) return node.childNodes.forEach(walk);
    const tex = node.getAttribute('data-tex');
    if (node.classList.contains('tex') && tex !== null) out.push(node.hasAttribute('data-tex-display') ? ` ${tex} ` : `$${tex}$`);
    else node.childNodes.forEach(walk);
    if (BREAKS.has(node.tagName)) out.push(' ');
  };
  frag.childNodes.forEach(walk);
  return out.join('');
}

/** Resolves a selection range to an anchor, or null when it is not usable lesson text. */
export function anchorOf(range: Range): AnchorResult | null {
  const startNode = boundaryNode(range, 'start');
  const endNode = boundaryNode(range, 'end');
  const start = placeOf(startNode);
  const end = placeOf(endNode);
  if (!start || !end) return null;

  const startTex = elementOf(startNode)?.closest<HTMLElement>('.tex') ?? null;
  const endTex = elementOf(endNode)?.closest<HTMLElement>('.tex') ?? null;
  const withinTex = startTex && startTex === endTex ? { latex: startTex.dataset.tex ?? '', display: startTex.hasAttribute('data-tex-display') } : null;

  const result = classifySelection({ start, end, text: selectedText(range), withinTex });
  if (result.kind === 'none') return null;
  if (result.kind === 'too-long') return { kind: 'too-long' };

  const endEl = elementOf(endNode)!;
  const insertAfter = endEl.closest('p, .eq, .code-block, .quiz-item') ?? endEl.closest('section.block') ?? endEl;
  return { kind: 'ok', anchor: { ...result.value, insertAfter } };
}
