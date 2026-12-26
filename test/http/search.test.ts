import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { VerifiedCourse } from '~/domain';
import { courseStatements, runStatements } from '~/store';
import { seedCourse } from '../../seed';
import { rawCourse } from '../domain/raw-course';
import { page, scan } from './page';

const fixture = seedCourse('gradient-descent-primer');

/** Second course, so that "finds X" also proves "does not return Y". */
beforeAll(async () => {
  const raw = rawCourse();
  raw.meta.slug = 'quantum-walks';
  raw.meta.title = 'Quantum walks on graphs';
  raw.meta.tags = ['quantum-computing'];
  raw.sources[0]!.title = 'Venegas-Andraca survey';
  await runStatements(
    env.DB,
    courseStatements({ kind: 'seed', course: VerifiedCourse.parse(raw), version: 1, publishedAt: 1_700_000_000_000 }),
  );
});

async function search(query: string): Promise<string[]> {
  const { status, html } = await page(`/?${query}`);
  expect(status, `GET /?${query}`).toBe(200);
  return (await scan(html, '[data-course-slug]', ['data-course-slug'])).map((c) => c.attrs['data-course-slug']!);
}
const q = (text: string) => `q=${encodeURIComponent(text)}`;

describe('catalog search', () => {
  it.each([
    ['title word', 'gradient'],
    ['title prefix', 'gradi'],
    ['tag', 'optimization'],
    ['hyphenated tag', 'machine-learning'],
    ['source title', 'primer'],
    ['mixed case and spacing', '  GRADIENT   Descent '],
  ])('finds the seeded course by %s and not the other course', async (_label, text) => {
    const found = await search(q(text));
    expect(found).toContain(fixture.meta.slug);
    expect(found).not.toContain('quantum-walks');
  });

  it('finds the other course by its own terms', async () => {
    expect(await search(q('quantum'))).toEqual(['quantum-walks']);
    expect(await search(q('venegas'))).toEqual(['quantum-walks']);
  });

  it('returns no cards and says so when nothing matches', async () => {
    const { html } = await page(`/?${q('black-scholes')}`);
    expect(await scan(html, '[data-course-slug]')).toEqual([]);
    expect((await scan(html, '.empty'))[0]?.text).toContain('No courses match');
  });

  it.each(['"', 'title:x', 'NEAR(a b)', '*', 'a OR', ')(', "it's", '%00'])('answers 200 to FTS syntax in the query: %s', async (text) => {
    await search(q(text));
  });

  it('shows every course for an empty query', async () => {
    expect(await search(q(''))).toEqual(expect.arrayContaining([fixture!.meta.slug, 'quantum-walks']));
  });

  it('filters by a tag chip', async () => {
    expect(await search('tag=quantum-computing')).toEqual(['quantum-walks']);
    expect(await search('tag=quantum')).toEqual([]);
  });

  it('combines text and tag', async () => {
    expect(await search(`${q('gradient')}&tag=optimization`)).toEqual([fixture!.meta.slug]);
    expect(await search(`${q('quantum')}&tag=optimization`)).toEqual([]);
  });
});
