import { type Chunk, type DocHash, chunkId } from '~/domain';

type ChunkFlag = Chunk['flags'][number];
type ChunkKind = Chunk['kind'];

export interface PageMarkdown {
  page: number;
  md: string;
  flags: readonly ChunkFlag[];
}

const MIN_TOKENS = 150;
const MAX_TOKENS = 400;
const tokens = (md: string) => Math.ceil(md.length / 4);

interface Atom {
  kind: ChunkKind;
  md: string;
}

const MATH_ENVS = new Set([
  'equation', 'align', 'aligned', 'gather', 'multline', 'eqnarray', 'split', 'alignat', 'flalign', 'displaymath', 'math',
  'array', 'cases', 'matrix', 'pmatrix', 'bmatrix',
]);
const TABLE_ENVS = new Set(['tabular', 'table', 'longtable']);
const CAPTION = /^(?:\*\*)?(?:Figure|Fig\.|Table)\s+\d+[.:]/i;

const countOf = (text: string, part: string) => text.split(part).length - 1;

/** The index of the first line from `from` on for which `closes` holds, or -1. */
const findLine = (lines: readonly string[], from: number, closes: (line: string) => boolean) => {
  for (let i = from; i < lines.length; i++) if (closes(lines[i]!)) return i;
  return -1;
};

/**
 * Splits one page of Markdown into whole blocks. A display equation, a LaTeX environment, a table, and a
 * fenced code block are each one atom, whatever blank lines they contain.
 */
function scanAtoms(md: string): Atom[] {
  const atoms: Atom[] = [];
  const lines = md.replaceAll('\r\n', '\n').split('\n');
  let para: string[] = [];
  let openDisplay = false;

  const push = (kind: ChunkKind, text: string) => {
    if (text.trim()) atoms.push({ kind, md: text.trim() });
  };
  const flushParagraph = () => {
    const text = para.join('\n').trim();
    push(CAPTION.test(text) ? 'caption' : 'text', text);
    para = [];
    openDisplay = false;
  };
  const block = (kind: ChunkKind, from: number, to: number) => {
    flushParagraph();
    push(kind, lines.slice(from, to + 1).join('\n'));
    return to;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const t = line.trim();
    if (t === '') {
      if (openDisplay) para.push('');
      else flushParagraph();
      continue;
    }
    if (!openDisplay) {
      const fence = /^(```|~~~)/.exec(t)?.[1];
      if (fence) {
        const close = findLine(lines, i + 1, (l) => l.trim().startsWith(fence));
        i = block('code', i, close < 0 ? lines.length - 1 : close);
        continue;
      }
      if (t.startsWith('$$')) {
        const n = countOf(t, '$$');
        if (n === 2 && t.endsWith('$$')) {
          i = block('equation', i, i);
          continue;
        }
        const close = n % 2 === 1 ? findLine(lines, i + 1, (l) => l.includes('$$')) : -1;
        if (close > 0) {
          i = block('equation', i, close);
          continue;
        }
      }
      if (t.startsWith('\\[')) {
        const close = t.includes('\\]') ? i : findLine(lines, i + 1, (l) => l.includes('\\]'));
        if (close >= 0) {
          i = block('equation', i, close);
          continue;
        }
      }
      const env = /^\\begin\{([^}]+)\}/.exec(t)?.[1];
      if (env) {
        const close = closingEnd(lines, i, env);
        if (close >= 0) {
          const name = env.replace(/\*$/, '');
          i = block(MATH_ENVS.has(name) ? 'equation' : TABLE_ENVS.has(name) ? 'table' : 'text', i, close);
          continue;
        }
      }
      if (t.startsWith('|')) {
        let end = i;
        while (end + 1 < lines.length && lines[end + 1]!.trim().startsWith('|')) end++;
        i = block('table', i, end);
        continue;
      }
      if (/^<table[\s>]/i.test(t)) {
        const close = findLine(lines, i, (l) => /<\/table>/i.test(l));
        if (close >= 0) {
          i = block('table', i, close);
          continue;
        }
      }
    }
    para.push(line);
    if (countOf(line, '$$') % 2 === 1) openDisplay = !openDisplay;
  }
  flushParagraph();
  return atoms;
}

function closingEnd(lines: readonly string[], from: number, env: string): number {
  const open = `\\begin{${env}}`;
  const close = `\\end{${env}}`;
  let depth = 0;
  for (let i = from; i < lines.length; i++) {
    depth += countOf(lines[i]!, open) - countOf(lines[i]!, close);
    if (depth <= 0) return i;
  }
  return -1;
}

/** Joins neighbouring text atoms up to about MAX_TOKENS. Every other kind stands alone. */
function merge(atoms: readonly Atom[]): Atom[] {
  const out: Atom[] = [];
  let run: string[] = [];
  let size = 0;
  const flush = () => {
    if (run.length > 0) out.push({ kind: 'text', md: run.join('\n\n') });
    run = [];
    size = 0;
  };
  for (const atom of atoms) {
    if (atom.kind !== 'text') {
      flush();
      out.push(atom);
      continue;
    }
    if (run.length > 0 && size + tokens(atom.md) > MAX_TOKENS) flush();
    run.push(atom.md);
    size += tokens(atom.md);
    if (size >= MIN_TOKENS) flush();
  }
  flush();
  return out;
}

/** The text of the `{…}` group that starts at `from`, honouring nesting and escaped braces. */
function group(text: string, from: number): { body: string; end: number } | null {
  if (text[from] !== '{') return null;
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return { body: text.slice(from + 1, i), end: i + 1 };
  }
  return null;
}

const FENCED = /^(```|~~~)[^\n]*\n[\s\S]*?(?:\n\1[^\n]*|(?![\s\S]))/gm;
const NEWCOMMAND = /\\(?:re)?(?:new|provide)command\*?\s*\{?\s*(\\[A-Za-z]+)\s*\}?\s*(?:\[\d\])?\s*(?:\[[^\]]*\])?\s*(?=\{)/g;
const OPERATOR = /\\DeclareMathOperator(\*?)\s*\{\s*(\\[A-Za-z]+)\s*\}\s*(?=\{)/g;
const DEF = /\\def\s*(\\[A-Za-z]+)(?:#\d)*\s*(?=\{)/g;

/** KaTeX macro definitions from `\newcommand`, `\def`, and `\DeclareMathOperator`. A later one wins. */
function collectMacros(md: string): Record<string, string> {
  const text = md.replace(FENCED, '');
  const found: { at: number; name: string; body: string }[] = [];
  for (const m of text.matchAll(NEWCOMMAND)) {
    const g = group(text, m.index + m[0].length);
    if (g) found.push({ at: m.index, name: m[1]!, body: g.body });
  }
  for (const m of text.matchAll(DEF)) {
    const g = group(text, m.index + m[0].length);
    if (g) found.push({ at: m.index, name: m[1]!, body: g.body });
  }
  for (const m of text.matchAll(OPERATOR)) {
    const g = group(text, m.index + m[0].length);
    if (g) found.push({ at: m.index, name: m[2]!, body: `\\operatorname${m[1]}{${g.body}}` });
  }
  return Object.fromEntries(found.sort((a, b) => a.at - b.at).map((m) => [m.name, m.body]));
}

/**
 * Pure. Splits each page's Markdown into citable chunks: whole blocks only, merged to about 150 to 400
 * tokens, with the page's flags on every chunk. Ordinals count from 0 on each page.
 */
export function chunkDocument(doc: DocHash, pages: readonly PageMarkdown[]): { chunks: Chunk[]; macros: Record<string, string> } {
  const chunks = pages.flatMap((p) =>
    merge(scanAtoms(p.md)).map(
      (atom, ordinal): Chunk => ({ id: chunkId(doc, p.page, ordinal), page: p.page, ordinal, kind: atom.kind, md: atom.md, flags: [...p.flags] }),
    ),
  );
  return { chunks, macros: collectMacros(pages.map((p) => p.md).join('\n\n')) };
}
