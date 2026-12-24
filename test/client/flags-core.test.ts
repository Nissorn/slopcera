import { describe, expect, it } from 'vitest';
import { FLAG_KINDS, defaultKind, flagHref, flagKindLabel, splitFlags } from '~/client/study/flags-core';
import { failureText } from '~/client/study/api';
import { FlagKind, FlagTarget, type FlagView } from '~/domain/study';

const target = (t: unknown) => FlagTarget.parse(t);

const flag = (over: Partial<FlagView> & { id: string }): FlagView =>
  ({ lessonSlug: 'two', lessonTitle: 'Two', version: 1, target: target({ kind: 'block', block: 'intro' }), kind: 'other', note: 'n', quote: null, createdAt: 1, status: 'open', ...over }) as FlagView;

describe('flag kinds', () => {
  it('offers exactly the kinds the server accepts, each with a label', () => {
    expect(FLAG_KINDS.map((k) => k.kind).sort()).toEqual([...FlagKind.options].sort());
    for (const { kind } of FLAG_KINDS) expect(flagKindLabel(kind)).not.toBe('');
  });

  it('preselects the kind that fits what was selected', () => {
    expect(defaultKind(target({ kind: 'quiz', item: 'q1' }))).toBe('quiz');
    expect(defaultKind(target({ kind: 'sentence', claim: 'intro#s0' }))).toBe('factual');
    expect(defaultKind(target({ kind: 'equation', block: 'update' }))).toBe('factual');
    expect(defaultKind(target({ kind: 'block', block: 'intro' }))).toBe('other');
  });
});

describe('flagHref', () => {
  it('links to the flagged block, sentence block, or quiz item on the lesson page', () => {
    expect(flagHref('c', flag({ id: 'a', target: target({ kind: 'block', block: 'intro' }) }))).toBe('/courses/c/two/#b-intro');
    expect(flagHref('c', flag({ id: 'a', target: target({ kind: 'sentence', claim: 'intro#s2' }) }))).toBe('/courses/c/two/#b-intro');
    expect(flagHref('c', flag({ id: 'a', target: target({ kind: 'equation', block: 'update' }) }))).toBe('/courses/c/two/#b-update');
    expect(flagHref('c', flag({ id: 'a', target: target({ kind: 'quiz', item: 'q1' }) }))).toBe('/courses/c/two/#q-q1');
  });
});

describe('splitFlags', () => {
  const flags = [
    flag({ id: 'old-open', createdAt: 1 }),
    flag({ id: 'new-open', createdAt: 9 }),
    flag({ id: 'rej', status: 'rejected', resolvedAt: 5, resolutionNote: 'no' }),
    flag({ id: 'acc', status: 'accepted', resolvedAt: 8, resolutionNote: null, reopened: true }),
  ];

  it('lists open flags newest first and resolutions by resolution time, newest first', () => {
    const { open, resolved } = splitFlags(flags);
    expect(open.map((f) => f.id)).toEqual(['new-open', 'old-open']);
    expect(resolved.map((f) => f.id)).toEqual(['acc', 'rej']);
  });

  it('cuts each list to the limit', () => {
    expect(splitFlags(flags, 1).open.map((f) => f.id)).toEqual(['new-open']);
    expect(splitFlags(flags, 1).resolved.map((f) => f.id)).toEqual(['acc']);
  });
});

describe('failureText', () => {
  it('shows the server sentence for a refused request and a sign-in prompt for 401', () => {
    expect(failureText(409, ' Too many open flags. ')).toBe('Too many open flags.');
    expect(failureText(401, '')).toBe('Sign in to do this.');
  });

  it('does not show a server error body', () => {
    expect(failureText(500, '<html>stack trace</html>')).toMatch(/Try again/);
    expect(failureText(404, '')).toMatch(/Try again/);
  });
});
