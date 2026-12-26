import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKGROUND_LABELS, summarize } from '~/domain';
import { seedCourse } from '../../seed';
import { fakeGoogle } from '../fakes/google';
import { app, signIn } from '../support';
import { page, scan } from './page';

const fixture = seedCourse('gradient-descent-primer');

afterEach(() => vi.unstubAllGlobals());

describe('catalog page', () => {
  it('is private to a signed-in learner, whose name is in the page, and is not private to a visitor', async () => {
    const cookie = await signIn(fakeGoogle().person({ name: 'Ada Lovelace' }));
    const signedIn = await app('/', { headers: { cookie } });
    expect(signedIn.headers.get('cache-control')).toBe('private, no-store');
    expect(await signedIn.text()).toContain('Ada Lovelace');
    expect(((await app('/')).headers.get('cache-control') ?? '').includes('private')).toBe(false);
  });

  it('lists the seeded course with title, summary, tags, target background, sources, and slop check counts, without signing in', async () => {
    const { status, html } = await page('/');
    expect(status).toBe(200);
    const [card] = await scan(html, `[data-course-slug="${fixture!.meta.slug}"]`);
    expect(card, 'a card for the seeded course').toBeDefined();

    const inCard = (selector: string) => scan(html, `[data-course-slug="${fixture!.meta.slug}"] ${selector}`);
    expect((await inCard('h2')).map((e) => e.text)).toEqual([fixture!.meta.title]);
    expect((await inCard('.summary')).map((e) => e.text)).toEqual([fixture!.meta.summary]);
    expect((await inCard('.tags li')).map((e) => e.text)).toEqual(fixture!.meta.tags);
    expect((await inCard('.background'))[0]?.text).toContain(BACKGROUND_LABELS[fixture!.meta.targetBackground]);
    for (const s of fixture!.sources) expect((await inCard('.sources'))[0]?.text, s.title).toContain(s.title);
    expect((await inCard('.lesson-count'))[0]?.text).toBe(`${fixture!.lessons.length} lessons`);

    const counts = summarize(fixture!.verification.lessons);
    const shown = (await inCard('.slop-counts li')).map((e) => e.text);
    expect(shown).toContain(`${counts.supported} supported`);
    expect(shown).toContain(`${counts.unsupported} unsupported`);
    expect(shown).toContain(`${counts.contradicted} contradicted`);
    expect(shown).toContain(`${counts.unverifiedEquations} unverified equation`);
  });

  it('links each card to the course overview', async () => {
    const { html } = await page('/');
    const links = await scan(html, `[data-course-slug="${fixture!.meta.slug}"] h2 a`, ['href']);
    expect(links.map((l) => l.attrs.href)).toEqual([`/courses/${fixture!.meta.slug}/`]);
    expect((await page(`/courses/${fixture!.meta.slug}/`)).status).toBe(200);
  });
});

describe('course overview page', () => {
  it('lists the lessons in order with their prerequisites, the sources, and the counts', async () => {
    const { status, html } = await page(`/courses/${fixture!.meta.slug}/`);
    expect(status).toBe(200);
    const lessons = await scan(html, '.lesson-list > li > a', ['href']);
    expect(lessons.map((l) => l.text)).toEqual(fixture!.lessons.map((l) => l.title));
    expect(lessons.map((l) => l.attrs.href)).toEqual(fixture!.lessons.map((l) => `/courses/${fixture!.meta.slug}/${l.slug}/`));
    const withPrereqs = await scan(html, '.lesson-list .prereqs');
    expect(withPrereqs.length).toBe(fixture!.lessons.filter((l) => l.prerequisites.length > 0).length);
    expect((await scan(html, '.source-list li'))[0]?.text).toContain(fixture!.sources[0]!.title);
    expect(await scan(html, '.slop-counts li')).toHaveLength(5);
  });

  it('returns 404 for a course that is not seeded', async () => {
    expect((await page('/courses/no-such-course/')).status).toBe(404);
  });
});
