import { type Judge, type JudgeInput, scriptedJudge } from '~/ai';
import type { ClaimId, ClaimLabel, LessonSlug, OptionId, QuizItemId } from '~/domain';
import { type LessonCheck, type LessonCheckInput, checkLesson, lessonCheckInput, parseDraftCourse } from '~/verify';
import { type RawCourse, rawCourse } from '../domain/raw-course';

type Label = ClaimLabel | { label: ClaimLabel; p: number; reason: string };

/** Loose views of the raw course, for tests that break one rule at a time. */
export type Loose = Record<string, any>;
export const blocks = (raw: RawCourse) => raw.lessons[0]!.blocks as Loose[];
export const quiz = (raw: RawCourse) => raw.lessons[0]!.quiz as Loose[];
export const chunks = (raw: RawCourse) => raw.sources[0]!.chunks as Loose[];

/** The raw lesson "one" and its course after `edit`, parsed through the import boundary. */
export type Edit = (raw: RawCourse) => void;

export function inputFor(edit: Edit = () => {}, slug = 'one'): LessonCheckInput {
  const raw = rawCourse();
  raw.lessons[0]!.allowedCites = ['abcdef12-p1-c0', 'abcdef12-p2-c1'];
  edit(raw);
  const parsed = parseDraftCourse(raw);
  if (!parsed.ok) throw new Error(`test course does not parse: ${JSON.stringify(parsed.errors)}`);
  return lessonCheckInput(parsed.course, slug as LessonSlug);
}

/** A judge that agrees with every sentence and the key of lesson "one" unless told otherwise. */
export function judgeFor(script: { labels?: Record<string, Label>; blind?: Record<string, OptionId | null>; outcome?: Parameters<typeof scriptedJudge>[0]['outcome'] } = {}) {
  return scriptedJudge({
    labels: { 'intro#s0': 'supported', 'intro#s1': 'supported', ...script.labels } as Record<ClaimId, Label>,
    blind: { q1: 'A', ...script.blind } as Record<QuizItemId, OptionId | null>,
    outcome: script.outcome,
  });
}

export type Checked = Extract<LessonCheck, { kind: 'checked' }>;

export async function check(edit?: Edit, judge: Judge = judgeFor(), slug = 'one'): Promise<Checked> {
  const out = await checkLesson(inputFor(edit, slug), judge);
  if (out.kind !== 'checked') throw new Error(`expected a checked lesson, got ${out.kind}: ${out.message}`);
  return out;
}

/** Wraps a judge to record the request it was given. */
export function recording(judge: Judge): Judge & { requests: JudgeInput[] } {
  const requests: JudgeInput[] = [];
  return {
    requests,
    promptVersion: judge.promptVersion,
    async judgeLesson(input) {
      requests.push(input);
      return judge.judgeLesson(input);
    },
  };
}
