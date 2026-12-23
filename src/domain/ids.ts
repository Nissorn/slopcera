import { z } from 'zod';

export const DocHash = z.string().regex(/^[0-9a-f]{8}$/).brand<'DocHash'>();
export type DocHash = z.infer<typeof DocHash>;

export const ChunkId = z
  .string()
  .regex(/^[0-9a-f]{8}-p\d+-c\d+$/)
  .brand<'ChunkId'>();
export type ChunkId = z.infer<typeof ChunkId>;

export function chunkId(doc: DocHash, page: number, ordinal: number): ChunkId {
  return `${doc}-p${page}-c${ordinal}` as ChunkId;
}

export function chunkDoc(id: ChunkId): DocHash {
  return id.slice(0, 8) as DocHash;
}

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80);

export const CourseSlug = slug.brand<'CourseSlug'>();
export type CourseSlug = z.infer<typeof CourseSlug>;

export const LessonSlug = slug.brand<'LessonSlug'>();
export type LessonSlug = z.infer<typeof LessonSlug>;

export const BlockId = z.string().regex(/^[a-z0-9-]{1,40}$/).brand<'BlockId'>();
export type BlockId = z.infer<typeof BlockId>;

export const QuizItemId = z.string().regex(/^[a-z0-9-]{1,40}$/).brand<'QuizItemId'>();
export type QuizItemId = z.infer<typeof QuizItemId>;

export type ClaimId = string & { readonly __brand: 'ClaimId' };
export const ClaimId = z.string().regex(/^[a-z0-9-]+#(?:s\d+|eq)$/).transform((s) => s as ClaimId);

export function claimId(block: BlockId, sentenceIndex: number): ClaimId {
  return `${block}#s${sentenceIndex}` as ClaimId;
}

/** A derived or unmatched equation is judged as one claim, so it can be accepted like a sentence. */
export function equationClaimId(block: BlockId): ClaimId {
  return `${block}#eq` as ClaimId;
}

export function qualifiedClaimId(lesson: LessonSlug, claim: ClaimId): string {
  return `${lesson}/${claim}`;
}

export const OptionId = z.enum(['A', 'B', 'C', 'D']);
export type OptionId = z.infer<typeof OptionId>;

export const Background = z.enum(['cs', 'physics', 'finance', 'biology', 'high-school']);
export type Background = z.infer<typeof Background>;

export const BACKGROUND_LABELS: Record<Background, string> = {
  cs: 'Computer science',
  physics: 'Physics',
  finance: 'Finance',
  biology: 'Biology',
  'high-school': 'High school',
};

export const CourseId = z.string().min(1).brand<'CourseId'>();
export type CourseId = z.infer<typeof CourseId>;

export type LessonRowId = string & { readonly __brand: 'LessonRowId' };
export function lessonRowId(course: CourseId, version: number, lesson: LessonSlug): LessonRowId {
  return `${course}/v${version}/${lesson}` as LessonRowId;
}

export const MODEL_STEPS = ['ocr', 'outline', 'lesson', 'quiz', 'judge', 'explainer', 'fallback'] as const;
export const ModelStep = z.enum(MODEL_STEPS);
export type ModelStep = z.infer<typeof ModelStep>;
