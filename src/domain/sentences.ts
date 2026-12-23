import { type BlockId, type ClaimId, claimId } from './ids';

/**
 * The ONE sentence splitter. The verifier (#4) splits prose into claims with it, and the
 * reader wraps the same ranges in <span data-claim>. If the two used different splitters,
 * a claim's status would land on the wrong words. Both import this function; nothing else
 * may split prose.
 *
 * Works on the Markdown source and returns source offsets, so the reader can render each
 * sentence's inline Markdown separately and keep the claim boundary exact.
 */
export interface Sentence {
  claimId: ClaimId;
  /** Inline Markdown of this sentence, trimmed. */
  md: string;
  /** Offsets into the input, trimmed: `md === input.slice(start, end)`. */
  start: number;
  end: number;
}

/** Stands in for masked characters. Private-use, so it never occurs in course text. */
const MASK = '\uE000';

/** Spans that must never split. Order matters: display math before inline math. */
const PROTECTED = [
  /\$\$[\s\S]*?\$\$/g,
  /\$[^$\n]+\$/g,
  /`[^`\n]+`/g,
  /\[[^\]\n]*\]\([^)\n]*\)/g,
  /\b(?:e\.g|i\.e|et al|cf|Eq|Eqs|Fig|Figs|Sec|vs|approx|resp)\./g,
];

const BOUNDARY = new RegExp(String.raw`([.!?]["')\]]?)\s+(?=[A-Z0-9$\\(${MASK}])|\n[ \t]*\n\s*`, 'g');

function mask(md: string): string {
  let out = md;
  for (const re of PROTECTED) out = out.replace(re, (m) => MASK.repeat(m.length));
  return out;
}

export function splitSentences(block: BlockId, md: string): Sentence[] {
  const masked = mask(md);
  const ranges: [number, number][] = [];
  let from = 0;
  for (const m of masked.matchAll(BOUNDARY)) {
    const terminator = m[1];
    ranges.push([from, m.index + (terminator ? terminator.length : 0)]);
    from = m.index + m[0].length;
  }
  ranges.push([from, md.length]);

  const sentences: Sentence[] = [];
  for (const [a, b] of ranges) {
    const raw = md.slice(a, b);
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    if (text === '') continue;
    sentences.push({
      claimId: claimId(block, sentences.length),
      md: text,
      start: a + lead,
      end: a + lead + text.length,
    });
  }
  return sentences;
}
