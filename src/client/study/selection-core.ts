import type { FlagTarget, SelectionAnchor } from '~/domain/study';
import { MAX_SELECTION, normalizeSelection } from '~/domain/plain';
import type { BlockId, QuizItemId } from '~/domain/ids';

/** Where one end of a selection sits, read from the DOM by `selection.ts`. */
export interface Place {
  block: string | null;
  quiz: string | null;
  /** `data-claim` of the enclosing sentence. */
  claim: string | null;
  /** Inside the `.eq` of an equation block. */
  equationBlock: boolean;
  /** `data-tex` source of the enclosing `.tex` element, not its rendered glyphs. */
  tex: string | null;
}

export interface SelectionFacts {
  start: Place;
  end: Place;
  /** Selected text with every `.tex` already replaced by `$data-tex$` and our own chrome removed. */
  text: string;
  /** Both ends sit inside the same `.tex` element. */
  withinTex: { latex: string; display: boolean } | null;
}

export interface Classified {
  anchor: SelectionAnchor;
  /** Normalized, at most MAX_SELECTION characters. LaTeX source when `latex` is true. */
  text: string;
  /** `text` is a whole equation, to be shown as display math. */
  latex: boolean;
  flagTarget: FlagTarget;
}

export type Classification = { kind: 'ok'; value: Classified } | { kind: 'too-long' } | { kind: 'none' };

const none: Classification = { kind: 'none' };

/**
 * Turns the facts about a selection into an anchor, the text to send, and the flag target, or says
 * why it cannot be used. A selection that crosses two blocks, or a block and a quiz item, has no
 * single anchor. Equations always give their LaTeX source, never what KaTeX drew.
 */
export function classifySelection(f: SelectionFacts): Classification {
  const { start, end } = f;
  const block = start.block !== null && start.block === end.block ? start.block : null;
  const quiz = start.quiz !== null && start.quiz === end.quiz ? start.quiz : null;
  if ((block === null) === (quiz === null)) return none;

  let raw: string | null;
  let latex = false;
  if (block !== null && start.equationBlock && end.equationBlock) {
    raw = start.tex ?? end.tex;
    latex = true;
  } else if (f.withinTex) {
    raw = f.withinTex.display ? f.withinTex.latex : `$${f.withinTex.latex}$`;
    latex = f.withinTex.display;
  } else {
    raw = f.text;
  }
  if (raw === null) return none;

  const normalized = normalizeSelection(raw);
  if (normalized === null) return raw.trim() === '' ? none : { kind: 'too-long' };

  const anchor: SelectionAnchor = block !== null ? { kind: 'block', block: block as BlockId } : { kind: 'quiz', item: quiz as QuizItemId };
  return { kind: 'ok', value: { anchor, text: normalized, latex, flagTarget: flagTargetOf(f, block, quiz) } };
}

function flagTargetOf(f: SelectionFacts, block: string | null, quiz: string | null): FlagTarget {
  if (quiz !== null) return { kind: 'quiz', item: quiz as QuizItemId };
  if (f.start.equationBlock && f.end.equationBlock) return { kind: 'equation', block: block as BlockId };
  if (f.start.claim !== null && f.start.claim === f.end.claim) return { kind: 'sentence', claim: f.start.claim };
  return { kind: 'block', block: block as BlockId };
}

/** The selection as stored with a note or saved explanation. A whole equation gets `$` markers so it renders as math later. */
export function savedQuote(c: Pick<Classified, 'text' | 'latex'>): string {
  const wrapped = `$${c.text}$`;
  return c.latex && wrapped.length <= MAX_SELECTION ? wrapped : c.text;
}
