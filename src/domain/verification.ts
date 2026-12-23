import { z } from 'zod';
import { BlockId, ChunkId, ClaimId, LessonSlug, OptionId, QuizItemId } from './ids';

/**
 * The slop check report. Produced by the verifier (#4), hand-written for the seed fixture (#2),
 * stored as course_version.report_json, and read by the catalog (counts) and the reader
 * (per-sentence status, equation chips).
 *
 * Counts are NEVER authored. `summarize()` derives them, `withCounts()` attaches them
 * right before the store writes the JSON, and D1 generated columns read them back
 * for the catalog. One source (the verdict lists), one derivation, no sync.
 */

export const ClaimLabel = z.enum(['supported', 'unsupported', 'contradicted']);
export type ClaimLabel = z.infer<typeof ClaimLabel>;

export const ClaimVerdict = z.object({
  claimId: ClaimId,
  blockId: BlockId,
  text: z.string(),
  cites: z.array(ChunkId),
  label: ClaimLabel,
  /** Judge probability for the chosen label. 1 for code-decided labels (uncited -> unsupported). */
  p: z.number().min(0).max(1),
  /** Set only when label is not 'supported'. */
  reason: z.string().nullable(),
  /** Creator acceptance of an 'unsupported' claim (#4). Shown to learners. */
  accepted: z.object({ reason: z.string().min(1) }).nullable().default(null),
});
export type ClaimVerdict = z.infer<typeof ClaimVerdict>;

export const EquationVerdict = z.object({
  blockId: BlockId,
  status: z.enum(['verbatim', 'unverified', 'mismatch']),
  matchedChunkId: ChunkId.nullable(),
  /** Set when status is 'unverified' (derived or unmatched, so the judge labelled it). */
  judged: ClaimLabel.nullable(),
});
export type EquationVerdict = z.infer<typeof EquationVerdict>;

export const QuizVerdict = z.object({
  quizItemId: QuizItemId,
  blindAnswer: OptionId.nullable(),
  agrees: z.boolean(),
});
export type QuizVerdict = z.infer<typeof QuizVerdict>;

export const CodeCheck = z.enum(['schema', 'citation', 'latex', 'equation', 'quiz']);
export const CodeCheckFailure = z.object({
  check: CodeCheck,
  /** JSON path into the DraftCourse, e.g. `lessons.2.blocks.4.cites.0`. */
  path: z.string(),
  message: z.string(),
});
export type CodeCheckFailure = z.infer<typeof CodeCheckFailure>;

export const LessonVerification = z.object({
  lesson: LessonSlug,
  codeChecks: z.array(CodeCheckFailure),
  claims: z.array(ClaimVerdict),
  equations: z.array(EquationVerdict),
  quizzes: z.array(QuizVerdict),
});
export type LessonVerification = z.infer<typeof LessonVerification>;

/** What gets authored or produced. No counts. */
export const CourseVerificationInput = z.object({
  checkedAt: z.iso.datetime(),
  /** null for hand-written fixtures. Record of what ran (spec "Record what ran"). */
  judge: z.object({ model: z.string(), promptVersion: z.string() }).nullable(),
  lessons: z.array(LessonVerification),
});
export type CourseVerificationInput = z.infer<typeof CourseVerificationInput>;

export const VerificationCounts = z.object({
  supported: z.number().int(),
  unsupported: z.number().int(),
  contradicted: z.number().int(),
  unverifiedEquations: z.number().int(),
  quizDisagreements: z.number().int(),
});
export type VerificationCounts = z.infer<typeof VerificationCounts>;

/** What is stored and read back. */
export const CourseVerification = CourseVerificationInput.extend({ counts: VerificationCounts });
export type CourseVerification = z.infer<typeof CourseVerification>;

/** Pure. Course-level when given all lessons, lesson-level when given one. */
export function summarize(lessons: readonly LessonVerification[]): VerificationCounts {
  // An accepted 'unsupported' claim still counts as unsupported: counts are facts, the reason is shown beside them.
  const counts: VerificationCounts = { supported: 0, unsupported: 0, contradicted: 0, unverifiedEquations: 0, quizDisagreements: 0 };
  for (const lesson of lessons) {
    for (const c of lesson.claims) counts[c.label] += 1;
    counts.unverifiedEquations += lesson.equations.filter((e) => e.status !== 'verbatim').length;
    counts.quizDisagreements += lesson.quizzes.filter((q) => !q.agrees).length;
  }
  return counts;
}

export function withCounts(report: CourseVerificationInput): CourseVerification {
  return { ...report, counts: summarize(report.lessons) };
}

/** Per-sentence display status in the reader. Contradicted never reaches a published page. */
export type SentenceStatus = 'supported' | 'unsupported' | 'accepted';
export function sentenceStatus(v: ClaimVerdict): SentenceStatus {
  switch (v.label) {
    case 'supported':
      return 'supported';
    case 'unsupported':
      return v.accepted ? 'accepted' : 'unsupported';
    case 'contradicted':
      throw new Error(`claim ${v.claimId} is contradicted: the publish gate invariant is broken`);
  }
}
