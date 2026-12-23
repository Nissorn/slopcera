import katex from 'katex';
import { type BlockId, type Chunk, type ChunkId, type CodeCheckFailure, type Lesson, type Sentence, splitSentences } from '~/domain';
import { mathSpans } from '~/reader/inline-md';
import type { LessonCheckInput } from './index';

export interface ProseSentences {
  blockIndex: number;
  blockId: BlockId;
  sentences: Sentence[];
}

export function proseSentences(lesson: Lesson): ProseSentences[] {
  return lesson.blocks.flatMap((b, blockIndex) =>
    b.kind === 'prose' ? [{ blockIndex, blockId: b.id, sentences: splitSentences(b.id, b.md) }] : [],
  );
}

export interface EquationFinding {
  blockIndex: number;
  blockId: BlockId;
  latex: string;
  origin: 'quoted' | 'derived';
  status: 'verbatim' | 'unverified' | 'mismatch';
  matchedChunkId: ChunkId | null;
}

export interface CodeCheckResult {
  failures: CodeCheckFailure[];
  equations: EquationFinding[];
}

export function runCodeChecks(input: LessonCheckInput, prose: readonly ProseSentences[]): CodeCheckResult {
  const equations = matchEquations(input);
  const citation = citationFailures(input);
  const latex = latexFailures(input, prose);
  const equation = equations
    .filter((e) => e.status === 'mismatch')
    .map((e): CodeCheckFailure => ({ check: 'equation', path: `blocks.${e.blockIndex}.latex`, message: 'quoted equation does not appear in its cited passages' }));
  return { failures: [...citation, ...latex, ...equation, ...quizFailures(input.lesson)], equations };
}

const fail = (check: CodeCheckFailure['check'], path: string, message: string): CodeCheckFailure => ({ check, path, message });

function citationFailures({ lesson, chunks }: LessonCheckInput): CodeCheckFailure[] {
  const allowed = new Set<string>(lesson.allowedCites);
  const out: CodeCheckFailure[] = [];
  const cite = (path: string, id: ChunkId) => {
    if (!chunks.has(id)) out.push(fail('citation', path, `chunk ${id} is not a chunk of this course`));
    else if (!allowed.has(id)) out.push(fail('citation', path, `chunk ${id} is outside this lesson's allowed set`));
  };
  lesson.allowedCites.forEach((id, i) => {
    if (!chunks.has(id)) out.push(fail('citation', `allowedCites.${i}`, `chunk ${id} is not a chunk of this course`));
  });
  lesson.blocks.forEach((b, bi) => b.cites.forEach((id, ci) => cite(`blocks.${bi}.cites.${ci}`, id)));
  lesson.quiz.forEach((q, qi) => {
    if (q.cites.length === 0) out.push(fail('citation', `quiz.${qi}.cites`, 'a quiz question must cite the passage that answers it'));
    q.cites.forEach((id, ci) => cite(`quiz.${qi}.cites.${ci}`, id));
  });
  return out;
}

function parseError({ macros }: LessonCheckInput) {
  const seen = new Map<string, string | null>();
  return (tex: string, display: boolean): string | null => {
    const key = `${display ? 'D' : 'I'}${tex}`;
    if (seen.has(key)) return seen.get(key)!;
    let message: string | null = null;
    try {
      katex.renderToString(tex, { throwOnError: true, displayMode: display, strict: 'ignore', trust: false, macros: { ...macros } });
    } catch (e) {
      if (!(e instanceof katex.ParseError)) throw e;
      message = e.message.replaceAll('\u0332', '');
    }
    seen.set(key, message);
    return message;
  };
}

function latexFailures(input: LessonCheckInput, prose: readonly ProseSentences[]): CodeCheckFailure[] {
  const { lesson } = input;
  const error = parseError(input);
  const out: CodeCheckFailure[] = [];
  const check = (path: string, text: string) => {
    for (const { tex, display } of mathSpans(text)) {
      const message = error(tex, display);
      if (message) out.push(fail('latex', path, message));
    }
  };

  const sentencesOf = new Map(prose.map((p) => [p.blockIndex, p.sentences]));
  lesson.blocks.forEach((b, bi) => {
    if (b.kind === 'equation') {
      const message = error(b.latex, true);
      if (message) out.push(fail('latex', `blocks.${bi}.latex`, message));
    }
    for (const s of sentencesOf.get(bi) ?? []) check(`blocks.${bi}.md`, s.md);
  });
  lesson.quiz.forEach((q, qi) => {
    check(`quiz.${qi}.stem`, q.stem);
    q.options.forEach((o, oi) => {
      check(`quiz.${qi}.options.${oi}.text`, o.text);
      if (o.misconception) check(`quiz.${qi}.options.${oi}.misconception.note`, o.misconception.note);
    });
    check(`quiz.${qi}.explanation`, q.explanation);
  });
  return out;
}

const MATH_NOISE = /\\(?:left|right|displaystyle)(?![a-zA-Z])|\\[,!]/g;

const normalizeTex = (tex: string) => tex.replace(MATH_NOISE, '').replace(/\s+/g, '').replace(/[.,;]+$/, '');

function equationsIn(chunk: Chunk): string[] {
  return (chunk.kind === 'equation' ? [chunk.md.replaceAll('$$', '')] : mathSpans(chunk.md).map((s) => s.tex)).map(normalizeTex);
}

function matchEquations({ lesson, chunks }: LessonCheckInput): EquationFinding[] {
  return lesson.blocks.flatMap((b, blockIndex): EquationFinding[] => {
    if (b.kind !== 'equation') return [];
    const found: EquationFinding = { blockIndex, blockId: b.id, latex: b.latex, origin: b.origin, status: 'unverified', matchedChunkId: null };
    if (b.origin === 'derived') return [found];
    const wanted = normalizeTex(b.latex);
    const match = b.cites.find((id) => chunks.has(id) && equationsIn(chunks.get(id)!).includes(wanted));
    return [match ? { ...found, status: 'verbatim', matchedChunkId: match } : { ...found, status: 'mismatch' }];
  });
}

const optionKey = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.,;:!?]+$/, '');

function quizFailures(lesson: Lesson): CodeCheckFailure[] {
  return lesson.quiz.flatMap((q, qi) => {
    const out: CodeCheckFailure[] = [];
    const at = (oi: number, rest: string) => `quiz.${qi}.options.${oi}.${rest}`;
    q.options.forEach((o, oi) => {
      const earlier = q.options.findIndex((other, j) => j < oi && optionKey(other.text) === optionKey(o.text));
      if (earlier >= 0) {
        const twoCorrect = o.id === q.correct || q.options[earlier]!.id === q.correct;
        out.push(fail('quiz', at(oi, 'text'), twoCorrect ? 'two options are correct' : `options ${q.options[earlier]!.id} and ${o.id} have the same text`));
      }
      if (o.id === q.correct && o.misconception) out.push(fail('quiz', at(oi, 'misconception'), 'the correct option must not have a misconception note'));
      if (o.id !== q.correct && !o.misconception) out.push(fail('quiz', at(oi, 'misconception'), 'a wrong option needs a misconception note'));
    });
    return out;
  });
}
