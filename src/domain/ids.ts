import { z } from 'zod';

/**
 * Branded identifiers. Every ID that crosses a module boundary is branded, so a
 * BlockId cannot be passed where a ChunkId is expected. Brands are minted only by
 * parsing (Zod) or by the constructor functions below.
 */

/** First 8 hex chars of the source PDF's SHA-256. */
export const DocHash = z.string().regex(/^[0-9a-f]{8}$/).brand<'DocHash'>();
export type DocHash = z.infer<typeof DocHash>;

/** Stable chunk ID: `docHash8-p{page}-c{ordinal}`. The doc prefix ties a chunk to its SourceDoc. */
export const ChunkId = z
  .string()
  .regex(/^[0-9a-f]{8}-p\d+-c\d+$/)
  .brand<'ChunkId'>();
export type ChunkId = z.infer<typeof ChunkId>;

export function chunkId(doc: DocHash, page: number, ordinal: number): ChunkId {
  return `${doc}-p${page}-c${ordinal}` as ChunkId;
}

/** The DocHash a ChunkId belongs to. Pure string slicing; the regex guarantees the shape. */
export function chunkDoc(id: ChunkId): DocHash {
  return id.slice(0, 8) as DocHash;
}

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80);

export const CourseSlug = slug.brand<'CourseSlug'>();
export type CourseSlug = z.infer<typeof CourseSlug>;

/** Stable across course versions. Lesson URLs and progress resume use it. */
export const LessonSlug = slug.brand<'LessonSlug'>();
export type LessonSlug = z.infer<typeof LessonSlug>;

/** Unique within a lesson. Rendered as the DOM anchor `b-{id}`. */
export const BlockId = z.string().regex(/^[a-z0-9-]{1,40}$/).brand<'BlockId'>();
export type BlockId = z.infer<typeof BlockId>;

export const QuizItemId = z.string().regex(/^[a-z0-9-]{1,40}$/).brand<'QuizItemId'>();
export type QuizItemId = z.infer<typeof QuizItemId>;

/** `${blockId}#s${sentenceIndex}`. Only claimId() mints one, from the shared splitter. */
export type ClaimId = string & { readonly __brand: 'ClaimId' };
export const ClaimId = z.string().regex(/^[a-z0-9-]+#s\d+$/).transform((s) => s as ClaimId);

export function claimId(block: BlockId, sentenceIndex: number): ClaimId {
  return `${block}#s${sentenceIndex}` as ClaimId;
}

export function qualifiedClaimId(lesson: LessonSlug, claim: ClaimId): string {
  return `${lesson}/${claim}`;
}

export const OptionId = z.enum(['A', 'B', 'C', 'D']);
export type OptionId = z.infer<typeof OptionId>;

/** Fixed list so explainer cache keys hit (research 02: free text never hits the cache). */
export const Background = z.enum(['cs', 'physics', 'finance', 'biology', 'high-school']);
export type Background = z.infer<typeof Background>;

export const BACKGROUND_LABELS: Record<Background, string> = {
  cs: 'Computer science',
  physics: 'Physics',
  finance: 'Finance',
  biology: 'Biology',
  'high-school': 'High school',
};

/** Course row primary key. Equal to the slug for seeds; a random id for user courses. */
export const CourseId = z.string().min(1).brand<'CourseId'>();
export type CourseId = z.infer<typeof CourseId>;

/**
 * Lesson row primary key, derived: `${courseId}/v${version}/${lessonSlug}`.
 * Derived IDs make writing the same course version twice an idempotent upsert.
 */
export type LessonRowId = string & { readonly __brand: 'LessonRowId' };
export function lessonRowId(course: CourseId, version: number, lesson: LessonSlug): LessonRowId {
  return `${course}/v${version}/${lesson}` as LessonRowId;
}

/**
 * The AI steps named in the spec. The ONE list: the registry schema, the ai_cache.kind
 * CHECK, and the fakes all derive from it (the SQL CHECK is asserted equal by a test).
 */
export const MODEL_STEPS = ['ocr', 'outline', 'lesson', 'quiz', 'judge', 'explainer', 'fallback'] as const;
export const ModelStep = z.enum(MODEL_STEPS);
export type ModelStep = z.infer<typeof ModelStep>;
