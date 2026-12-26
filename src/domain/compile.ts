import { z } from 'zod';
import { SourceDoc } from './course';
import { Background } from './ids';

export interface TokenUsage {
  input: number;
  output: number;
}

export type CompileKind = 'course' | 'lesson';
export type CompileStatus = 'running' | 'paused' | 'ready' | 'failed';

export const CompileStep = z.discriminatedUnion('phase', [
  z.object({ phase: z.literal('read'), done: z.number().int().min(0), total: z.number().int().min(0) }),
  z.object({ phase: z.literal('outline') }),
  z.object({ phase: z.literal('lessons'), done: z.number().int().min(0), total: z.number().int().min(0) }),
  z.object({ phase: z.literal('quizzes'), done: z.number().int().min(0), total: z.number().int().min(0) }),
  z.object({ phase: z.literal('check'), done: z.number().int().min(0), total: z.number().int().min(0) }),
]);
export type CompileStep = z.infer<typeof CompileStep>;
export type CompilePhase = CompileStep['phase'];

export interface CallRecord {
  model: string;
  promptVersion: string;
  usage: TokenUsage | null;
  cached: boolean;
}

export const PageFlag = z.enum(['hidden-text', 'injection-pattern', 'scanned-page']);
export type PageFlag = z.infer<typeof PageFlag>;

export const CompileRequest = z.object({
  background: Background,
  prerequisitesNote: z.string().trim().max(600).nullable(),
  sources: z
    .array(
      z.object({
        sha256: SourceDoc.shape.sha256,
        title: z.string().trim().min(1).max(200),
        url: z.url().nullable(),
        license: z.string().trim().min(1).max(200),
        pages: z
          .array(z.object({ page: z.number().int().min(1), text: z.string(), flags: z.array(PageFlag) }))
          .min(1)
          .max(1000)
          // The number of pages sent stands for the length of the PDF, so none may be skipped or renumbered.
          .refine((pages) => pages.every((p, i) => p.page === i + 1), 'Send every page of the PDF, in order, numbered from 1.'),
      }),
    )
    .min(1)
    .max(3),
});
export type CompileRequest = z.infer<typeof CompileRequest>;

export type CompileInput = Omit<CompileRequest, 'sources'> & {
  sources: (Omit<CompileRequest['sources'][number], 'pages'> & { pageCount: number })[];
};

export interface CompileJobView {
  id: string;
  kind: CompileKind;
  status: CompileStatus;
  step: CompileStep;
  error: string | null;
  course: { slug: string; title: string } | null;
  lesson: string | null;
  review: string | null;
  createdAt: number;
}
