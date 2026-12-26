import { z } from 'zod';
import { type Block, BlockId, CourseSlug, DraftCourse, LessonSlug, type VerifiedCourse, blockText, equationClaimId } from '~/domain';
import type { Acceptance } from '~/verify';
import plan from './planted.json';

export const PlantedPlan = z.object({
  course: CourseSlug,
  lesson: LessonSlug,
  edits: z.array(z.object({ block: BlockId, text: z.string().min(1) })).min(1),
});
export type PlantedPlan = z.infer<typeof PlantedPlan>;

export const plantedPlan = (): PlantedPlan => PlantedPlan.parse(plan);

/** What the form route stores: CRLF becomes LF and the ends are trimmed. */
const normalized = (text: string) => text.replaceAll('\r\n', '\n').trim();

const withText = (b: Block, text: string): Block =>
  b.kind === 'prose' ? { ...b, md: text } : b.kind === 'equation' ? { ...b, latex: text } : { ...b, code: text };

export interface PlantedDraft {
  draft: DraftCourse;
  /** The seed course's acceptances for this lesson, so the restored lesson can open the gate as the seed did. */
  accepted: Acceptance[];
  plantedBlocks: BlockId[];
}

export const plantedSlug = (course: string) => `${course}-planted`;

/** A one-lesson draft copy of a seed lesson with the plan's edits applied. Each edited block remembers its original. */
export function plantedDraft(course: VerifiedCourse, planned: PlantedPlan = plantedPlan()): PlantedDraft {
  const lessonIndex = course.lessons.findIndex((l) => l.slug === planned.lesson);
  const lesson = course.lessons[lessonIndex];
  if (!lesson) throw new Error(`course ${course.meta.slug} has no lesson ${planned.lesson}`);

  const edits = new Map(planned.edits.map((e) => [e.block as string, normalized(e.text)]));
  for (const id of edits.keys()) if (!lesson.blocks.some((b) => b.id === id)) throw new Error(`lesson ${lesson.slug} has no block ${id}`);

  const blocks = lesson.blocks.map((b): Block => {
    const planted = edits.get(b.id);
    if (planted === undefined) return b;
    const original = normalized(blockText(b));
    if (planted === original) throw new Error(`the planted text of block ${b.id} equals its original`);
    return { ...withText(b, planted), planted: { original } };
  });

  const cited = new Set<string>([...lesson.allowedCites, ...blocks.flatMap((b) => b.cites), ...lesson.quiz.flatMap((q) => q.cites)]);
  const sources = course.sources
    .map((d) => ({ ...d, chunks: d.chunks.filter((c) => cited.has(c.id)) }))
    .filter((d) => d.chunks.length > 0);

  const draft = DraftCourse.parse({
    meta: { ...course.meta, slug: plantedSlug(course.meta.slug), title: `Planted-error demo: ${course.meta.title}` },
    sources,
    lessons: [{ ...lesson, prerequisites: [], blocks }],
  });

  const report = course.verification.lessons[lessonIndex]!;
  const latex = new Map(lesson.blocks.flatMap((b) => (b.kind === 'equation' ? [[b.id as string, b.latex] as const] : [])));
  const accepted: Acceptance[] = [
    ...report.claims.flatMap((c) => (c.accepted ? [{ claimId: c.claimId, text: c.text, reason: c.accepted.reason }] : [])),
    ...report.equations.flatMap((e) =>
      e.accepted ? [{ claimId: equationClaimId(e.blockId), text: latex.get(e.blockId) ?? '', reason: e.accepted.reason }] : [],
    ),
  ];
  return { draft, accepted, plantedBlocks: [...edits.keys()] as BlockId[] };
}

/** The draft with some planted blocks put back to their original text. */
export function restoring(draft: DraftCourse, restored: ReadonlySet<string>): DraftCourse {
  return {
    ...draft,
    lessons: draft.lessons.map((l) => ({
      ...l,
      blocks: l.blocks.map((b) => (b.planted && restored.has(b.id) ? withText(b, b.planted.original) : b)),
    })),
  };
}
