import { beforeEach, describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { href } from '~/reader';
import { seedCourse } from '../../seed';
import { fakeDecisions } from '../fakes/decisions';
import { fakeGoogle } from '../fakes/google';
import { signIn } from '../support';
import { STEM, publishCourse } from './creator';
import { page, scan } from './page';

const seed = seedCourse('gradient-descent-primer');
const seedSlug = seed!.meta.slug;
const BUTTON = '[data-use-with-ai]';
const attrs = ['data-use-with-ai', 'data-course-title'];

beforeEach(async () => {
  fakeDecisions().script.quizzes.set(STEM, 'A');
  await env.DB.prepare(`DELETE FROM ai_cache`).run();
});

describe('the Use with my AI button', () => {
  it('is on the overview and on every lesson of a seeded course, with the course slug and title', async () => {
    const overview = await scan((await page(href(seedSlug))).html, BUTTON, attrs);
    expect(overview.map((b) => b.attrs)).toEqual([{ 'data-use-with-ai': seedSlug, 'data-course-title': seed!.meta.title }]);
    expect(overview[0]!.text).toBe('Use with my AI');

    for (const lesson of seed!.lessons) {
      const found = await scan((await page(href(seedSlug, lesson.slug))).html, BUTTON, attrs);
      expect(found.map((b) => b.attrs), lesson.slug).toEqual([{ 'data-use-with-ai': seedSlug, 'data-course-title': seed!.meta.title }]);
    }
  });

  it('is on the overview and lessons of a published creator course', async () => {
    await publishCourse(await signIn(fakeGoogle().person()), 'ai-pub');
    const overview = await scan((await page(href('ai-pub' as never))).html, BUTTON, attrs);
    expect(overview.map((b) => b.attrs['data-use-with-ai'])).toEqual(['ai-pub']);
    expect(overview[0]!.attrs['data-course-title']).toBeTruthy();

    const lesson = await scan((await page(href('ai-pub' as never, 'one' as never))).html, BUTTON, attrs);
    expect(lesson.map((b) => b.attrs['data-use-with-ai'])).toEqual(['ai-pub']);
  });
});
