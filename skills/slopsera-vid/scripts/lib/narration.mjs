// Turns a get_lesson reply into the narration script. Only what passed the slop check gets in.
import { FUNCTIONS, SYMBOLS, parseMath } from '../engine/mathtype.js';

export const EQUATION_CUE = 'Look at this equation.';

const MATH_SPAN = /(?<!\\)(\$\$?)((?:\\[\s\S]|[^$\\])+?)\1/g;
const HOLE = '\uE000';

export function mathProblem(latex) {
  return latex.trim() === '' ? 'empty equation' : (parseMath(latex).errors[0] ?? null);
}

/** A sentence as runs of plain text and inline math, with the markdown marks removed from the text. */
export function sentenceRuns(sentence) {
  const math = [];
  const text = sentence
    .replace(MATH_SPAN, (_, __, latex) => {
      math.push(latex);
      return HOLE;
    })
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(\S(?:[^*]*\S)?)\*/g, '$1')
    .replace(/\\\$/g, '$');
  const runs = [];
  text.split(HOLE).forEach((s, i) => {
    if (i > 0) runs.push({ math: true, s: math[i - 1] });
    if (s) runs.push({ math: false, s });
  });
  return runs;
}

const OPERATORS = {
  '=': 'equals', '+': 'plus', '−': 'minus', '<': 'is less than', '>': 'is greater than', '≤': 'is at most',
  '≥': 'is at least', '≈': 'is approximately', '≠': 'is not equal to', '→': 'goes to', '·': 'times', '×': 'times',
  '/': 'over', '∈': 'in', '∇': 'gradient of', '∂': 'partial', '∞': 'infinity', ',': ',',
};
const FUNCTION_WORDS = { ln: 'natural log', lim: 'limit', det: 'determinant', max: 'max', min: 'min' };
const NAMES = new Map(Object.entries(SYMBOLS).filter(([, ch]) => /[α-ωΑ-Ωϑϕϵℓ]/.test(ch)).map(([name, ch]) => [ch, name.replace(/^var/, '')]));

// Any other letter before "(" may be a factor, as in x(1−x), and saying "of" would claim a function.
const FUNCTION_LETTERS = new Set(['f', 'g']);

const namesFunction = (node) =>
  node.t === 'fn' ||
  (node.t === 'sym' && FUNCTION_LETTERS.has(node.ch)) ||
  (node.t === 'scripts' && namesFunction(node.base)) ||
  ((node.t === 'hat' || node.t === 'bar') && node.body.length === 1 && namesFunction(node.body[0]));

/** How to read a parsed formula aloud, or null when there is no reading that is safe to guess. */
function words(nodes) {
  const out = [];
  let callable = false;
  let depth = 0;
  for (const node of nodes) {
    let said = null;
    if (node.t === 'space') continue;
    if (node.t === 'sym' && node.ch === '(') {
      if (!callable) return null;
      depth += 1;
      said = 'of';
    } else if (node.t === 'sym' && node.ch === ')') {
      if (depth === 0) return null;
      depth -= 1;
      said = '';
    } else if (node.t === 'sym') {
      if (OPERATORS[node.ch]) {
        said = OPERATORS[node.ch];
      } else if (/^[A-Za-z]+$/.test(node.ch)) said = node.ch.split('').join(' ');
      else said = /^[0-9.]+$/.test(node.ch) ? node.ch : (NAMES.get(node.ch) ?? null);
    } else if (node.t === 'fn') said = FUNCTION_WORDS[node.name] ?? (FUNCTIONS.has(node.name) ? node.name : null);
    else if (node.t === 'text') said = node.s;
    else if (node.t === 'group') said = words(node.body);
    else if (node.t === 'hat' || node.t === 'bar') {
      const body = words(node.body);
      said = body === null ? null : `${body} ${node.t}`;
    } else if (node.t === 'frac') {
      const simple = (list) => list.length === 1 && (list[0].t === 'sym' || list[0].t === 'scripts');
      const num = simple(node.num) ? words(node.num) : null;
      const den = simple(node.den) ? words(node.den) : null;
      said = num === null || den === null ? null : `${num} over ${den}`;
    } else if (node.t === 'scripts') {
      const base = words([node.base]);
      const sub = node.sub ? words(node.sub) : '';
      const sup = node.sup ? words(node.sup) : '';
      if (base === null || sub === null || sup === null) return null;
      const power = sup === '' ? '' : sup === '2' ? 'squared' : sup === '3' ? 'cubed' : `to the ${sup}`;
      said = [base, sub && `sub ${sub}`, power].filter(Boolean).join(' ');
    }
    if (said === null) return null;
    out.push(said);
    callable = namesFunction(node);
  }
  return depth === 0 ? out.filter(Boolean).join(' ').replace(/ ,/g, ',') : null;
}

/** The words to speak for a sentence. Math with no safe reading stays as `$…$` for the creator to write out. */
export function speech(sentence) {
  return sentenceRuns(sentence)
    .map((r) => (r.math ? (words(parseMath(r.s).ast) ?? `$${r.s}$`) : r.s))
    .join('')
    .replace(/\[\[|\]\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const STATUS_WHY = {
  unsupported: 'the slop check found no support for it in the source',
  accepted: 'the creator accepted it with a reason, and the source does not support it',
};

export function narrationFrom(lesson) {
  const lines = [];
  const leftOut = [];
  const id = (kind) => `${kind}${String(lines.length + 1).padStart(2, '0')}`;
  for (const block of lesson.blocks) {
    if (block.kind === 'prose') {
      for (const { text, status } of block.sentences) {
        const undrawable = status === 'supported' && sentenceRuns(text).map((r) => r.math && mathProblem(r.s)).find(Boolean);
        if (status !== 'supported') leftOut.push({ text, why: STATUS_WHY[status] ?? `status ${status}` });
        else if (undrawable) leftOut.push({ text, why: `cannot draw its inline math: ${undrawable}` });
        else lines.push({ id: id('s'), sentence: text, say: speech(text) });
      }
    } else if (block.kind === 'equation') {
      const passed = block.acceptedReason === null && (block.status === 'verbatim' || block.judged === 'supported');
      const undrawable = passed && mathProblem(block.latex);
      if (!passed) leftOut.push({ text: block.latex, why: 'the equation did not pass the slop check' });
      else if (undrawable) leftOut.push({ text: block.latex, why: `cannot draw this equation: ${undrawable}` });
      else lines.push({ id: id('e'), equation: block.latex, say: EQUATION_CUE });
    } else {
      leftOut.push({ text: block.code, why: 'code blocks are not slop checked' });
    }
  }
  return { course: lesson.course, lesson: lesson.slug, version: lesson.version, title: lesson.title, lines, leftOut };
}

/** The ids of the lines, and "title", whose on-screen text is not the lesson's own. Only `say` is the creator's to write. */
export function screenChanges({ title, lines }, lesson) {
  const own = narrationFrom(lesson);
  const byId = new Map(own.lines.map((l) => [l.id, l]));
  const changed = lines.filter((l) => {
    const was = byId.get(l.id);
    return !was || l.sentence !== was.sentence || l.equation !== was.equation;
  });
  return [...(title === own.title ? [] : ['title']), ...changed.map((l) => l.id)];
}
