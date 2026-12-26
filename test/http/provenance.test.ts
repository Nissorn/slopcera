import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedCourse } from '../../seed';
import { fakeDecisions } from '../fakes/decisions';
import { fakeGoogle } from '../fakes/google';
import { app, signIn } from '../support';
import { STEM, accept, check, draftCourse, importCourse, publish, publishCourse, setYoutube, type DraftJson } from './creator';
import { mcpOk, mintToken } from './mcp';
import { scan } from './page';

const LABEL = 'Source text supplied by the creator';
const seed = seedCourse('gradient-descent-primer');

let google: ReturnType<typeof fakeGoogle>;
let judge: ReturnType<typeof fakeDecisions>;
beforeEach(async () => {
  google = fakeGoogle();
  judge = fakeDecisions();
  judge.script.quizzes.set(STEM, 'A');
  await env.DB.prepare(`DELETE FROM ai_cache`).run();
});
afterEach(() => vi.unstubAllGlobals());

const creator = () => signIn(google.person());
const text = async (path: string) => (await app(path)).text();
const labels = async (path: string, selector: string) => (await scan(await text(path), selector)).map((n) => n.text);

const popoverLabels = (path: string) => labels(path, '.source-chunk [data-creator-source]');

/** A course body that claims a better provenance than its route gives it, at every level a client might try. */
function claimingSlopsera(slug: string) {
  const course = draftCourse(slug);
  const source = { ...course.sources[0]!, provenance: 'slopsera', suppliedBy: null, chunks: course.sources[0]!.chunks.map((c) => ({ ...c, provenance: 'slopsera' })) };
  return { ...course, provenance: 'slopsera', sources: [source] };
}

async function publishDraft(cookie: string, slug: string) {
  await check(cookie, slug, 'one');
  await check(cookie, slug, 'two');
  await accept(cookie, slug, 'two', 'note#s0', 'Background fact.');
  expect((await publish(cookie, slug)).status).toBe(303);
}

/** A source of its own, so the course is the first writer of its doc whatever ran before. */
function ownSource(course: DraftJson | ReturnType<typeof claimingSlopsera>, hex: string) {
  return JSON.parse(JSON.stringify(course).replaceAll('abcdef12', hex)) as typeof course;
}

const writeRoutes: [string, string, (cookie: string, body: object) => Promise<unknown>][] = [
  ['web import', 'a1a1a1a1', async (cookie, body) => expect((await importCourse(cookie, body)).status).toBe(201)],
  ['MCP create_draft_course', 'b2b2b2b2', async (cookie, body) => mcpOk('create_draft_course', { course: body }, await mintToken(cookie))],
];

describe.each(writeRoutes)('a source written by %s', (_route, hex, write) => {
  const slug = `by-${hex}`;
  beforeEach(async () => {
    if ((await app(`/courses/${slug}/`)).status === 200) return;
    const cookie = await creator();
    await write(cookie, ownSource(claimingSlopsera(slug), hex));
    await publishDraft(cookie, slug);
  });

  it('is labeled on the lesson popovers, whatever provenance the body claims', async () => {
    expect(await popoverLabels(`/courses/${slug}/one/`)).toEqual([LABEL, LABEL]);
  });

  it('is labeled on the course overview source list', async () => {
    expect(await labels(`/courses/${slug}/`, '.source-list [data-creator-source]')).toEqual([LABEL]);
  });

  it('is labeled in the MCP tools that return source text', async () => {
    const lesson = await mcpOk('get_lesson', { course: slug, lesson: 'one' });
    expect(lesson.passages.map((p: { sourceLabel?: string }) => p.sourceLabel)).toEqual([LABEL, LABEL]);
    const found = await mcpOk('search_chunks', { course: slug, query: 'gradient descent' });
    expect(found.passages.length).toBeGreaterThan(0);
    for (const hit of found.passages) expect(hit.sourceLabel).toBe(LABEL);
  });

  it('is labeled in the agent bundle, on each source chunk', async () => {
    const chunks = (await text(`/api/courses/${slug}/bundle.md`)).split('## Source chunks')[1]!.split('## Answer key')[0]!;
    const headings = chunks.split('\n').filter((l) => l.startsWith('### '));
    expect(headings).toHaveLength(2);
    for (const h of headings) expect(h).toContain(LABEL);
  });
});

describe('a seeded source', () => {
  const lesson = seed.lessons[0]!.slug;

  it('carries no creator label on the overview, the bundle, or the MCP reads', async () => {
    expect(await labels(`/courses/${seed.meta.slug}/`, '.source-list [data-creator-source]')).toEqual([]);
    expect(await text(`/api/courses/${seed.meta.slug}/bundle.md`)).not.toContain(LABEL);
    for (const [tool, args] of [
      ['get_lesson', { course: seed.meta.slug, lesson }],
      ['search_chunks', { course: seed.meta.slug, query: 'gradient descent' }],
    ] as const) {
      const found = await mcpOk(tool, args);
      expect(found.passages.length, tool).toBeGreaterThan(0);
      expect(JSON.stringify(found), tool).not.toContain(LABEL);
    }
  });
});

describe('the source label', () => {
  it('marks every citation popover of an imported course, and none of a seeded one', async () => {
    await publishCourse(await creator(), 'label-import');
    expect(await popoverLabels('/courses/label-import/one/')).toEqual([LABEL, LABEL]);

    const seeded = `/courses/${seed.meta.slug}/${seed.lessons[0]!.slug}/`;
    expect((await scan(await text(seeded), '.source-chunk')).length).toBeGreaterThan(0);
    expect(await popoverLabels(seeded)).toEqual([]);
  });
});

describe('the video label', () => {
  it('sits with a lesson video, and is absent from a lesson with none', async () => {
    const cookie = await creator();
    expect((await importCourse(cookie, draftCourse('with-video'))).status).toBe(201);
    expect((await setYoutube(cookie, 'with-video', 'one', 'https://youtu.be/dQw4w9WgXcQ')).status).toBe(303);
    await publishDraft(cookie, 'with-video');

    expect(await labels('/courses/with-video/one/', '[data-video-note]')).toEqual(['Video not slop checked']);
    expect((await scan(await text('/courses/with-video/two/'), '[data-video-note]'))).toEqual([]);
  });
});
