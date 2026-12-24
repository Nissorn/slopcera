import type { Background } from './ids';
import type { FlagKind, FlagTarget, LessonRef } from './study';

export const BACKGROUND_LABELS: Record<Background, string> = {
  cs: 'Computer science',
  physics: 'Physics',
  finance: 'Finance',
  biology: 'Biology',
  'high-school': 'High school',
};

export const MAX_SELECTION = 300;

declare const normalized: unique symbol;
/** Selected text that went through `normalizeSelection`. Only that function makes one. */
export type NormalizedSelection = string & { readonly [normalized]: true };

/**
 * The one normalization of selected text. The explainer's cache key is built from its output, so the
 * browser, the server, and the demo seed script must all call this and never their own.
 */
export function normalizeSelection(text: string): NormalizedSelection | null {
  const t = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  return t.length === 0 || t.length > MAX_SELECTION ? null : (t as NormalizedSelection);
}

export const FLAG_KINDS: readonly { kind: FlagKind; label: string; short: string }[] = [
  { kind: 'factual', label: 'The text is wrong or the source does not say it', short: 'Wrong or unsupported' },
  { kind: 'citation', label: 'A citation points to the wrong passage', short: 'Bad citation' },
  { kind: 'quiz', label: 'A quiz question or answer is wrong', short: 'Quiz problem' },
  { kind: 'render', label: 'Something is broken on the page', short: 'Broken page' },
  { kind: 'other', label: 'Something else', short: 'Other' },
];

export const flagKindLabel = (kind: FlagKind): string => FLAG_KINDS.find((k) => k.kind === kind)!.short;

export function targetLabel(target: FlagTarget): string {
  switch (target.kind) {
    case 'sentence':
      return 'A sentence';
    case 'equation':
      return 'An equation';
    case 'quiz':
      return 'A quiz question';
    case 'block':
      return 'A passage';
  }
}

/** Safe on a `LessonRef` alone: its regex guarantees the three parts. Lives here so the browser can use it without zod. */
export function parseLessonRef(ref: LessonRef): { course: string; version: number; lesson: string } {
  const [course, version, lesson] = ref.split('/') as [string, string, string];
  return { course, version: Number(version.slice(1)), lesson };
}
