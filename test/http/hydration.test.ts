import { afterEach, describe, expect, it, vi } from 'vitest';
import { href } from '~/reader';
import { fakeGoogle } from '../fakes/google';
import { signIn } from '../support';
import { enrollForm, lessonUrl, lessons, slug } from './learner';
import { attr, page, scan } from './page';

afterEach(() => vi.unstubAllGlobals());

describe('prerendered course and lesson pages', () => {
  it('are the same bytes for a signed-in learner and a visitor, so they stay free static assets', async () => {
    const sid = await signIn(fakeGoogle().person());
    await enrollForm(sid);
    for (const path of [href(slug), lessonUrl(0)]) {
      const visitor = await page(path);
      const learner = await page(path, { headers: { cookie: sid } });
      expect(learner.html, path).toBe(visitor.html);
    }
  });

  it('ask a visitor to sign in from the lesson, and come back to the same lesson', async () => {
    const { html } = await page(lessonUrl(1));
    expect(await attr(html, '[data-when="out"] a', 'href')).toEqual([`/signin?next=${encodeURIComponent(lessonUrl(1))}`]);
    expect(await attr(html, '.nav [data-account]', 'href')).toEqual([`/signin?next=${encodeURIComponent(lessonUrl(1))}`]);
  });

  it('offer one-click enrollment on the course page that posts to the server and returns to the course', async () => {
    const { html } = await page(href(slug));
    expect(await attr(html, '.enroll-card form', 'action')).toEqual(['/learning/enroll']);
    expect(await attr(html, '.enroll-card form', 'method')).toEqual(['post']);
    expect(await attr(html, '.enroll-card input[name=course]', 'value')).toEqual([slug]);
    expect(await attr(html, '.enroll-card input[name=next]', 'value')).toEqual([href(slug)]);
    expect((await scan(html, '.enroll-card button[type=submit]'))[0]?.text).toBe('Enroll');
    expect(await attr(html, '.enroll-card input[name=pace]', 'value')).toEqual(['per-week', 'target']);
    expect(await attr(html, '.enroll-card input[name=lessons]', 'value')).toEqual(['3']);
  });

  it('offer enrollment from the lesson rail too, and a control to mark the lesson complete', async () => {
    const { html } = await page(lessonUrl(2));
    expect(await attr(html, '.rail [data-when="none"] input[name=next]', 'value')).toEqual([lessonUrl(2)]);
    expect((await scan(html, '.rail [data-when="enrolled"] button[data-complete]')).length).toBe(1);
    expect(await scan(html, '.course-link'), 'the course link is unchanged').toHaveLength(1);
  });

  it('list every lesson of the course with a slot for its state', async () => {
    const { html } = await page(href(slug));
    expect(await attr(html, '.lesson-list > li', 'data-lesson-slug')).toEqual(lessons.map((l) => l.slug));
  });
});
