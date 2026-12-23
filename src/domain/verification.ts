import { z } from 'zod';
import { BlockId, ChunkId, ClaimId, LessonSlug, OptionId, QuizItemId } from './ids';

export const ClaimLabel = z.enum(['supported', 'unsupported', 'contradicted']);
export type ClaimLabel = z.infer<typeof ClaimLabel>;

export const ClaimVerdict = z.object({
  claimId: ClaimId,
  blockId: BlockId,
  text: z.string(),
  cites: z.array(ChunkId),
  label: ClaimLabel,
  p: z.number().min(0).max(1),
  reason: z.string().nullable(),
  accepted: z.object({ reason: z.string().min(1) }).nullable().default(null),
});
export type ClaimVerdict = z.infer<typeof ClaimVerdict>;

export const EquationVerdict = z.object({
  blockId: BlockId,
  status: z.enum(['verbatim', 'unverified', 'mismatch']),
  matchedChunkId: ChunkId.nullable(),
  judged: ClaimLabel.nullable(),
  accepted: z.object({ reason: z.string().min(1) }).nullable().default(null),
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

export const CourseVerificationInput = z.object({
  checkedAt: z.iso.datetime(),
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

export const CourseVerification = CourseVerificationInput.extend({ counts: VerificationCounts });
export type CourseVerification = z.infer<typeof CourseVerification>;

export function summarize(lessons: readonly LessonVerification[]): VerificationCounts {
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
