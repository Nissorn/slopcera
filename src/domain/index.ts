// Public surface of the domain module. Pure: no D1, no fetch, no Astro.
export * from './ids'; // brands, MODEL_STEPS, Background
export {
  Block,
  Chunk,
  ChunkKind,
  CourseMeta,
  DraftCourse,
  Lesson,
  QuizItem,
  QuizOption,
  SourceDoc,
  VerifiedCourse,
  chunkIndex,
  type ProseBlock,
} from './course';
export {
  ClaimLabel,
  ClaimVerdict,
  CodeCheckFailure,
  CourseVerification,
  CourseVerificationInput,
  EquationVerdict,
  LessonVerification,
  QuizVerdict,
  VerificationCounts,
  sentenceStatus,
  summarize,
  withCounts,
  type SentenceStatus,
} from './verification';
export { splitSentences, type Sentence } from './sentences';
