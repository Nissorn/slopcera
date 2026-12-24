import type { FlagView } from '~/domain/study';
import { listCourseFlags } from './api';
import { el } from './dom';
import { inlineMarkdown } from './render';
import { flagHref, flagKindLabel, splitFlags, targetLabel } from './flags-core';

const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

function card(course: string, f: FlagView): HTMLElement {
  const outcome =
    f.status === 'open'
      ? el('span', { class: 'pill', 'data-status': 'open' }, 'Open')
      : f.status === 'accepted'
        ? el('span', { class: 'pill', 'data-status': 'accepted' }, f.reopened ? 'Accepted · lesson reopened for the slop check' : 'Accepted')
        : el('span', { class: 'pill', 'data-status': 'rejected' }, 'Rejected');
  const when = f.status === 'open' ? `Flagged ${date(f.createdAt)}` : `Resolved ${date(f.resolvedAt)}`;
  const reply = f.status !== 'open' && f.resolutionNote ? el('p', { class: 'flag-reply' }, el('b', {}, 'Creator: '), f.resolutionNote) : null;
  return el(
    'li',
    { class: 'flag' },
    el('p', { class: 'flag-head' }, outcome, el('a', { href: flagHref(course, f) }, f.lessonTitle), el('span', { class: 'muted' }, `version ${f.version} · ${when}`)),
    f.quote ? el('blockquote', { class: 'flag-quote' }, inlineMarkdown(f.quote, 'flag-quote-text')) : null,
    el('p', { class: 'flag-note' }, el('b', {}, `${targetLabel(f.target)} · ${flagKindLabel(f.kind)}: `), f.note),
    reply,
  );
}

/** Lists a course's open flags and past resolutions from the public endpoint. All text goes in as text, never markup. */
export async function mountCourseFlags(root: HTMLElement): Promise<void> {
  const course = root.dataset.course;
  if (!course) return;
  const body = root.querySelector<HTMLElement>('[data-flags-body]') ?? root;
  const r = await listCourseFlags(course);
  if (!r.ok) {
    body.replaceChildren(el('p', { class: 'muted' }, 'Reader flags could not be loaded.'));
    return;
  }
  const { open, resolved } = splitFlags(r.value.flags);
  if (open.length === 0 && resolved.length === 0) {
    body.replaceChildren(el('p', { class: 'muted' }, 'No reader flags yet. Select text in a lesson to flag it.'));
    return;
  }
  const list = (title: string, flags: FlagView[]) =>
    flags.length === 0 ? null : el('div', { class: 'flag-group' }, el('h3', {}, `${title} (${flags.length})`), el('ul', { class: 'flag-list' }, ...flags.map((f) => card(course, f))));
  body.replaceChildren(...([list('Open', open), list('Resolved', resolved)].filter(Boolean) as Node[]));
}

const root = document.querySelector<HTMLElement>('[data-course-flags]');
if (root) void mountCourseFlags(root);
