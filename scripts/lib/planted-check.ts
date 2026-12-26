import type { Judge } from '~/ai';
import { type LessonVerification, blockText, equationClaimId, splitSentences } from '~/domain';
import { type GateResult, type LessonCheck, checkLesson, lessonCheckInput, mergeAcceptances, publishGate } from '~/verify';
import { type PlantedDraft, restoring } from '../../seed/demo/planted';

export interface Variant {
  /** The planted blocks put back to their original text in this variant. */
  restored: string[];
  verification: LessonVerification;
  gate: GateResult;
}

/**
 * Runs the slop check on every combination of planted and restored blocks, in the order a presenter might
 * restore them. The judge request, and so the `ai_cache` key, differs for each combination.
 */
export async function checkVariants({ draft, accepted, plantedBlocks }: PlantedDraft, judge: Judge): Promise<Variant[]> {
  const lessonSlug = draft.lessons[0]!.slug;
  const variants: Variant[] = [];
  for (let mask = 0; mask < 2 ** plantedBlocks.length; mask++) {
    const restored = plantedBlocks.filter((_, i) => mask & (1 << i));
    const course = restoring(draft, new Set(restored));
    const check: LessonCheck = await checkLesson(lessonCheckInput(course, lessonSlug), judge);
    if (check.kind !== 'checked') throw new Error(`restored [${restored.join(', ')}]: the judge was unavailable (${check.reason}): ${check.message}`);
    const lesson = course.lessons[0]!;
    const verification = mergeAcceptances(check.verification, accepted, lesson);
    const gate = publishGate([{ slug: lessonSlug, state: { kind: 'fresh', verification, judge: check.judge, checkedAt: 0 } }]);
    variants.push({ restored, verification, gate });
  }
  return variants;
}

/** The claim ids a check should flag while every planted block is in place: each changed sentence, and each planted equation. */
export function plantedClaimIds({ draft, plantedBlocks }: PlantedDraft): string[] {
  return draft.lessons[0]!.blocks.flatMap((b) => {
    if (!plantedBlocks.includes(b.id)) return [];
    if (b.kind === 'equation') return [equationClaimId(b.id) as string];
    const original = new Set(splitSentences(b.id, b.planted!.original).map((s) => s.md));
    return splitSentences(b.id, blockText(b)).filter((s) => !original.has(s.md)).map((s) => s.claimId as string);
  });
}

/** What must hold for the demo script to work. An empty list means it does. */
export function demoProblems({ draft, plantedBlocks }: PlantedDraft, variants: readonly Variant[]): string[] {
  const problems: string[] = [];
  const planted = variants.find((v) => v.restored.length === 0)!;
  const restored = variants.find((v) => v.restored.length === plantedBlocks.length)!;
  const lesson = draft.lessons[0]!;

  for (const id of plantedBlocks) {
    const block = lesson.blocks.find((b) => b.id === id)!;
    if (block.kind === 'equation') {
      const verdict = planted.verification.equations.find((e) => e.blockId === id);
      if (verdict?.judged !== 'contradicted') problems.push(`planted equation ${id} was not flagged red: the judge said ${verdict?.judged ?? 'nothing'}, the code check said ${verdict?.status}`);
    } else if (block.kind === 'prose') {
      const original = new Set(splitSentences(block.id, block.planted!.original).map((s) => s.md));
      const changed = planted.verification.claims.filter((c) => c.blockId === id && !original.has(c.text));
      if (changed.length === 0) problems.push(`planted block ${id} has no sentence that differs from its original`);
      for (const c of changed) if (c.label !== 'contradicted') problems.push(`planted sentence ${c.claimId} was not flagged red: the judge said ${c.label}`);
    } else {
      problems.push(`planted block ${id} is code, which the slop check does not judge`);
    }
  }
  if (planted.gate.open) problems.push('the publish gate is open with every planted block in place');
  if (!restored.gate.open) {
    const why = restored.gate.blockers.map((b) => `${b.kind}${'claimId' in b ? ` ${b.claimId}` : ''}`).join(', ');
    problems.push(`the publish gate stays closed with every planted block restored: ${why}`);
  }
  return problems;
}
