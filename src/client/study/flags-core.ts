import type { FlagKind, FlagTarget, FlagView } from '~/domain/study';

export const FLAG_KINDS: readonly { kind: FlagKind; label: string; short: string }[] = [
  { kind: 'factual', label: 'The text is wrong or the source does not say it', short: 'Wrong or unsupported' },
  { kind: 'citation', label: 'A citation points to the wrong passage', short: 'Bad citation' },
  { kind: 'quiz', label: 'A quiz question or answer is wrong', short: 'Quiz problem' },
  { kind: 'render', label: 'Something is broken on the page', short: 'Broken page' },
  { kind: 'other', label: 'Something else', short: 'Other' },
];

export const flagKindLabel = (kind: FlagKind): string => FLAG_KINDS.find((k) => k.kind === kind)!.short;

/** The kind a learner most likely means for what they selected. */
export function defaultKind(target: FlagTarget): FlagKind {
  return target.kind === 'quiz' ? 'quiz' : target.kind === 'block' ? 'other' : 'factual';
}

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

/** The lesson page, scrolled to the flagged block or quiz item. */
export function flagHref(course: string, flag: Pick<FlagView, 'lessonSlug' | 'target'>): string {
  const t = flag.target;
  const hash = t.kind === 'quiz' ? `q-${t.item}` : `b-${t.kind === 'sentence' ? t.claim.split('#')[0] : t.block}`;
  return `/courses/${course}/${flag.lessonSlug}/#${hash}`;
}

/** Open flags first, then resolutions with the newest on top. Each list is cut to `limit`. */
export function splitFlags(flags: readonly FlagView[], limit = 50): { open: FlagView[]; resolved: Extract<FlagView, { status: 'accepted' | 'rejected' }>[] } {
  const open = flags.filter((f) => f.status === 'open').sort((a, b) => b.createdAt - a.createdAt);
  const resolved = flags
    .filter((f): f is Extract<FlagView, { status: 'accepted' | 'rejected' }> => f.status !== 'open')
    .sort((a, b) => b.resolvedAt - a.resolvedAt);
  return { open: open.slice(0, limit), resolved: resolved.slice(0, limit) };
}
