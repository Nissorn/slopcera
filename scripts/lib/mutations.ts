import { z } from 'zod';
import { DraftCourse, OptionId, splitSentences } from '~/domain';

const id = z.string().regex(/^[a-z0-9-]+$/);
const textEdit = { id, lesson: z.string(), block: z.string(), find: z.string().min(1), replace: z.string() };

export const Mutation = z.discriminatedUnion('type', [
  z.object({ ...textEdit, type: z.literal('wrong-equation') }),
  z.object({ ...textEdit, type: z.literal('contradicted-sentence') }),
  z.object({
    id,
    type: z.literal('wrong-answer-key'),
    lesson: z.string(),
    quiz: z.string(),
    correct: OptionId,
    /** Leaves the misconception notes where they are, so the code check on notes also trips. */
    keepNotes: z.boolean().default(false),
  }),
]);
export type Mutation = z.infer<typeof Mutation>;

export const MutationFile = z.object({ course: z.string(), mutations: z.array(Mutation).min(1) });
export type MutationFile = z.infer<typeof MutationFile>;

/** The thing a planted error damages. A claim target is one sentence, so one error per claim. */
export type Target =
  | { kind: 'claim'; lesson: string; block: string; claimId: string }
  | { kind: 'equation'; lesson: string; block: string }
  | { kind: 'quiz'; lesson: string; quiz: string };

export interface Planted {
  id: string;
  type: string;
  target: Target;
}

export const targetKey = (t: Target): string =>
  t.kind === 'claim' ? `${t.lesson}/claim:${t.claimId}` : t.kind === 'equation' ? `${t.lesson}/eq:${t.block}` : `${t.lesson}/quiz:${t.quiz}`;

export const typeLabel = (m: Mutation): string => (m.type === 'wrong-answer-key' && m.keepNotes ? 'wrong-answer-key (notes kept)' : m.type);

function replaceOnce(m: { id: string; find: string; replace: string }, text: string, where: string): { text: string; at: number } {
  if (m.find === m.replace) throw new Error(`mutation ${m.id}: find and replace are the same`);
  const at = text.indexOf(m.find);
  if (at < 0) throw new Error(`mutation ${m.id}: find string ${JSON.stringify(m.find)} is not in ${where}. The course changed; update the mutation`);
  if (text.indexOf(m.find, at + 1) >= 0) throw new Error(`mutation ${m.id}: find string ${JSON.stringify(m.find)} occurs more than once in ${where}`);
  return { text: text.slice(0, at) + m.replace + text.slice(at + m.find.length), at };
}

/**
 * Plants every mutation into a copy of the course. Throws when a mutation no longer applies, damages
 * more than one sentence, or changes the sentence count, so a stale file never produces a number.
 */
export function applyMutations(course: DraftCourse, file: MutationFile): { course: DraftCourse; planted: Planted[] } {
  const copy = structuredClone(course);
  const planted: Planted[] = [];
  const seenIds = new Set<string>();
  const seenTargets = new Set<string>();

  for (const m of file.mutations) {
    if (seenIds.has(m.id)) throw new Error(`mutation id ${m.id} is used twice`);
    seenIds.add(m.id);
    const lesson = copy.lessons.find((l) => l.slug === m.lesson);
    if (!lesson) throw new Error(`mutation ${m.id}: no lesson ${m.lesson}`);

    let target: Target;
    if (m.type === 'wrong-answer-key') {
      const q = lesson.quiz.find((item) => item.id === m.quiz);
      if (!q) throw new Error(`mutation ${m.id}: lesson ${m.lesson} has no quiz item ${m.quiz}`);
      if (q.correct === m.correct) throw new Error(`mutation ${m.id}: ${m.correct} is already the key of ${m.quiz}`);
      if (!m.keepNotes) {
        const [oldKey, newKey] = [q.options.find((o) => o.id === q.correct)!, q.options.find((o) => o.id === m.correct)!];
        oldKey.misconception = newKey.misconception;
        newKey.misconception = null;
      }
      q.correct = m.correct;
      target = { kind: 'quiz', lesson: m.lesson, quiz: m.quiz };
    } else {
      const block = lesson.blocks.find((b) => b.id === m.block);
      if (!block) throw new Error(`mutation ${m.id}: lesson ${m.lesson} has no block ${m.block}`);
      if (m.type === 'wrong-equation') {
        if (block.kind !== 'equation') throw new Error(`mutation ${m.id}: block ${m.block} is ${block.kind}, not an equation`);
        block.latex = replaceOnce(m, block.latex, `block ${m.block}`).text;
        target = { kind: 'equation', lesson: m.lesson, block: m.block };
      } else {
        if (block.kind !== 'prose') throw new Error(`mutation ${m.id}: block ${m.block} is ${block.kind}, not prose`);
        const before = splitSentences(block.id, block.md);
        const { text, at } = replaceOnce(m, block.md, `block ${m.block}`);
        const hit = before.find((s) => s.start <= at && at + m.find.length <= s.end);
        if (!hit) throw new Error(`mutation ${m.id}: find string crosses a sentence boundary, so it would damage two claims`);
        block.md = text;
        const after = splitSentences(block.id, block.md);
        if (after.length !== before.length) throw new Error(`mutation ${m.id}: the edit changes the sentence count, which would shift claim ids`);
        target = { kind: 'claim', lesson: m.lesson, block: m.block, claimId: hit.claimId };
      }
    }
    const key = targetKey(target);
    if (seenTargets.has(key)) throw new Error(`mutation ${m.id}: another mutation already plants an error in ${key}. Plant one error per claim`);
    seenTargets.add(key);
    planted.push({ id: m.id, type: typeLabel(m), target });
  }
  return { course: DraftCourse.parse(copy), planted };
}
