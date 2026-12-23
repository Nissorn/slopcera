import { type BlockId, type ClaimId, claimId } from './ids';

export interface Sentence {
  claimId: ClaimId;
  md: string;
  start: number;
  end: number;
}

const MASK_CHAR = '\uE000';

const PROTECTED_SPANS = [
  /\$\$[\s\S]*?\$\$/g,
  /\$[^$\n]+\$/g,
  /`[^`\n]+`/g,
  /\[[^\]\n]*\]\([^)\n]*\)/g,
  /\b(?:e\.g|i\.e|et al|cf|Eq|Eqs|Fig|Figs|Sec|vs|approx|resp)\./g,
];

const BOUNDARY = new RegExp(String.raw`([.!?]["')\]]?)\s+(?=[A-Z0-9$\\(${MASK_CHAR}])|\n[ \t]*\n\s*`, 'g');

function mask(md: string): string {
  let out = md;
  for (const re of PROTECTED_SPANS) out = out.replace(re, (m) => MASK_CHAR.repeat(m.length));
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
