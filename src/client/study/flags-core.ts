import type { FlagKind, FlagTarget, FlagView } from '~/domain/study';

export function defaultKind(target: FlagTarget): FlagKind {
  return target.kind === 'quiz' ? 'quiz' : target.kind === 'block' ? 'other' : 'factual';
}

export function flagHref(course: string, flag: Pick<FlagView, 'lessonSlug' | 'target'>): string {
  const t = flag.target;
  const hash = t.kind === 'quiz' ? `q-${t.item}` : `b-${t.kind === 'sentence' ? t.claim.split('#')[0] : t.block}`;
  return `/courses/${course}/${flag.lessonSlug}/#${hash}`;
}

/** Open flags first, then resolutions with the newest on top. */
export function splitFlags(flags: readonly FlagView[]): { open: FlagView[]; resolved: Extract<FlagView, { status: 'accepted' | 'rejected' }>[] } {
  const open = flags.filter((f) => f.status === 'open').sort((a, b) => b.createdAt - a.createdAt);
  const resolved = flags
    .filter((f): f is Extract<FlagView, { status: 'accepted' | 'rejected' }> => f.status !== 'open')
    .sort((a, b) => b.resolvedAt - a.resolvedAt);
  return { open, resolved };
}
