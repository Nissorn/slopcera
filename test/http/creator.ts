import { expect } from 'vitest';
import { app, form, json } from '../support';
import { attr, scan } from './page';

export const DOC = 'abcdef12';
export const P1 = `${DOC}-p1-c0`;
export const P2 = `${DOC}-p2-c1`;

export const SENTENCE = {
  walks: 'Gradient descent walks downhill.',
  step: 'It needs a step size.',
  momentum: 'Momentum helps.',
};
export const STEM = 'Which way does it step?';

export function draftCourse(slug: string) {
  return {
    meta: { slug, title: `Course ${slug}`, summary: 'A tiny course.', tags: ['mini'], targetBackground: 'cs' },
    sources: [
      {
        id: DOC,
        title: 'Primer',
        url: null,
        sha256: DOC.padEnd(64, '0'),
        pageCount: 3,
        license: 'CC-BY-4.0',
        ingest: 'hand-written',
        chunks: [
          { id: P1, page: 1, ordinal: 0, kind: 'text', md: 'Gradient descent follows the negative gradient.' },
          { id: P2, page: 2, ordinal: 1, kind: 'equation', md: '$$x_{k+1} = x_k - \\eta \\nabla f(x_k)$$' },
        ],
      },
    ],
    lessons: [
      {
        slug: 'one',
        title: 'One',
        allowedCites: [P1, P2],
        blocks: [
          { id: 'intro', kind: 'prose', cites: [P1], md: `${SENTENCE.walks} ${SENTENCE.step}` },
          { id: 'update', kind: 'equation', origin: 'quoted', cites: [P2], latex: 'x_{k+1} = x_k - \\eta \\nabla f(x_k)' },
        ],
        quiz: [
          {
            id: 'q1',
            stem: STEM,
            options: [
              { id: 'A', text: 'Downhill', misconception: null },
              { id: 'B', text: 'Uphill', misconception: { note: 'That is ascent.', block: 'intro' } },
              { id: 'C', text: 'Sideways', misconception: { note: 'Not along the gradient.', block: 'intro' } },
              { id: 'D', text: 'Randomly', misconception: { note: 'It is deterministic.', block: 'update' } },
            ],
            correct: 'A',
            explanation: 'It follows the negative gradient.',
            cites: [P1],
          },
        ],
      },
      {
        slug: 'two',
        title: 'Two',
        prerequisites: ['one'],
        allowedCites: [],
        blocks: [{ id: 'note', kind: 'prose', cites: [], md: SENTENCE.momentum }],
      },
    ],
  };
}

export type DraftJson = ReturnType<typeof draftCourse>;

export const importCourse = (cookie: string | null, body: unknown, contentType?: string) =>
  json('/api/create/courses', cookie, body, contentType);

export const lessonPath = (slug: string, lesson: string) => `/create/${slug}/${lesson}/`;
export const check = (cookie: string, slug: string, lesson: string) => form(`${lessonPath(slug, lesson)}check`, cookie, {});
export const editBlock = (cookie: string, slug: string, lesson: string, block: string, text: string) =>
  form(`${lessonPath(slug, lesson)}blocks`, cookie, { block, text });
export const accept = (cookie: string, slug: string, lesson: string, claim: string, reason: string) =>
  form(`${lessonPath(slug, lesson)}accept`, cookie, { claim, reason });
export const setYoutube = (cookie: string, slug: string, lesson: string, url: string) =>
  form(`${lessonPath(slug, lesson)}youtube`, cookie, { url });

export const get = (path: string, cookie: string) => app(path, { headers: { cookie } });

export async function revOf(cookie: string, slug: string): Promise<string> {
  const [rev] = await attr(await (await get(`/create/${slug}/`, cookie)).text(), 'form.publish input[name="rev"]', 'value');
  if (!rev) throw new Error(`the review page of ${slug} has no publish form`);
  return rev;
}

export const publish = async (cookie: string, slug: string, rev?: string) =>
  form(`/create/${slug}/publish`, cookie, { rev: rev ?? (await revOf(cookie, slug)) });

export const html = async (path: string, cookie: string) => (await get(path, cookie)).text();

export async function importAs(cookie: string, slug: string): Promise<string> {
  expect((await importCourse(cookie, draftCourse(slug))).status).toBe(201);
  return cookie;
}

/** Lesson slug to its state on the creator's review page. */
export async function lessonStates(cookie: string, slug: string): Promise<Record<string, string | null>> {
  const rows = await scan(await html(`/create/${slug}/`, cookie), '.review-lessons li', ['data-lesson-slug', 'data-state']);
  return Object.fromEntries(rows.map((r) => [r.attrs['data-lesson-slug'], r.attrs['data-state']]));
}

/** Imports the tiny course, checks both lessons, accepts the one unsupported sentence, and publishes version 1. */
export async function publishCourse(cookie: string, slug: string): Promise<string> {
  await importAs(cookie, slug);
  await check(cookie, slug, 'one');
  await check(cookie, slug, 'two');
  await accept(cookie, slug, 'two', 'note#s0', 'Background fact.');
  expect((await publish(cookie, slug)).status).toBe(303);
  return cookie;
}
