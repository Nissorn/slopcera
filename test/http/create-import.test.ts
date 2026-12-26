import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedCourse } from '../../seed';
import { fakeGoogle } from '../fakes/google';
import { app, signIn } from '../support';
import { draftCourse, get, importCourse } from './creator';
import { scan } from './page';

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
});
afterEach(() => vi.unstubAllGlobals());

const creator = () => signIn(google.person());

describe('importing a course as JSON', () => {
  it('refuses a visitor who is not signed in', async () => {
    const res = await importCourse(null, draftCourse('signed-out'));
    expect(res.status).toBe(401);
  });

  it('refuses a body that is not JSON by content type', async () => {
    const res = await importCourse(await creator(), JSON.stringify(draftCourse('wrong-type')), 'text/plain');
    expect(res.status).toBe(415);
  });

  it('reports unparseable JSON at the root path', async () => {
    const res = await importCourse(await creator(), '{"meta": ');
    expect(res.status).toBe(400);
    const { errors } = await res.json<{ errors: { path: string; message: string }[] }>();
    expect(errors).toHaveLength(1);
    expect(errors[0]!.path).toBe('');
  });

  it('reports a schema error with its dotted path and reason', async () => {
    const sid = await creator();
    const missing = draftCourse('bad-schema') as Record<string, any>;
    delete missing.meta.title;
    const res = await importCourse(sid, missing);
    expect(res.status).toBe(400);
    expect((await res.json<{ errors: unknown[] }>()).errors).toEqual([
      { path: 'meta.title', message: 'Invalid input: expected string, received undefined' },
    ]);

    const order = draftCourse('bad-order') as Record<string, any>;
    order.lessons[1].prerequisites = ['three'];
    const rule = await importCourse(sid, order);
    expect(rule.status).toBe(400);
    expect((await rule.json<{ errors: unknown[] }>()).errors).toEqual([
      { path: 'lessons.1.prerequisites.0', message: 'prerequisite three must name an earlier lesson' },
    ]);
  });

  it('creates a draft, links to its review page, and lists it under my courses', async () => {
    const sid = await creator();
    const res = await importCourse(sid, draftCourse('fresh-import'));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ slug: 'fresh-import', review: '/create/fresh-import/' });

    const mine = await get('/create/', sid);
    expect(mine.status).toBe(200);
    const rows = await scan(await mine.text(), '[data-course-slug="fresh-import"]');
    expect(rows[0]?.text).toContain('Course fresh-import');
    expect(rows[0]?.text).toContain('Draft');
  });

  it('replaces my own draft on a second import with 200', async () => {
    const sid = await creator();
    expect((await importCourse(sid, draftCourse('reimport'))).status).toBe(201);
    const second = draftCourse('reimport');
    second.meta.title = 'Retitled';
    const res = await importCourse(sid, second);
    expect(res.status).toBe(200);
    const rows = await scan(await (await get('/create/', sid)).text(), '[data-course-slug="reimport"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.text).toContain('Retitled');
  });

  it("refuses a seed course's slug and another creator's slug at meta.slug", async () => {
    const seedSlug = seedCourse('gradient-descent-primer').meta.slug;
    const seed = await importCourse(await creator(), draftCourse(seedSlug));
    expect(seed.status).toBe(409);
    expect((await seed.json<{ errors: { path: string }[] }>()).errors[0]!.path).toBe('meta.slug');

    expect((await importCourse(await creator(), draftCourse('taken'))).status).toBe(201);
    const other = await importCourse(await creator(), draftCourse('taken'));
    expect(other.status).toBe(409);
    expect((await other.json<{ errors: { path: string }[] }>()).errors[0]!.path).toBe('meta.slug');
  });

  it.each(['new', 'compiles'])('refuses the slug %s, which a creator page owns, and says why', async (slug) => {
    const sid = await creator();
    const res = await importCourse(sid, draftCourse(slug));
    expect(res.status).toBe(400);
    const { errors } = await res.json<{ errors: { path: string; message: string }[] }>();
    expect(errors).toEqual([{ path: 'meta.slug', message: expect.stringContaining('reserved') }]);
    expect(await scan(await (await get('/create/', sid)).text(), `[data-course-slug="${slug}"]`)).toHaveLength(0);
  });

  it('refuses a stored source doc whose chunks differ, at the chunk that differs', async () => {
    const seedDoc = structuredClone(seedCourse('gradient-descent-primer').sources[0]!);
    seedDoc.chunks[1]!.md = 'A different passage.';
    const course = { ...draftCourse('changed-doc'), sources: [seedDoc] } as Record<string, any>;
    for (const l of course.lessons) {
      l.allowedCites = [];
      for (const b of l.blocks) b.cites = [];
      for (const q of l.quiz ?? []) q.cites = [];
    }
    const res = await importCourse(await creator(), course);
    expect(res.status).toBe(409);
    expect((await res.json<{ errors: { path: string }[] }>()).errors.map((e) => e.path)).toEqual(['sources.0.chunks.1.md']);
  });

  it.each([
    ['sha256', (d: Record<string, any>) => (d.sha256 = d.id + (d.sha256.endsWith('f') ? '0' : 'f').repeat(56))],
    ['pageCount', (d: Record<string, any>) => (d.pageCount += 1)],
    ['macros', (d: Record<string, any>) => (d.macros = { ...d.macros, '\\RR': '\\mathbb{R}' })],
  ])('refuses a stored source doc whose %s differs, at that field', async (field, edit) => {
    const seedDoc = structuredClone(seedCourse('gradient-descent-primer').sources[0]!) as Record<string, any>;
    edit(seedDoc);
    const course = { ...draftCourse(`changed-${field.toLowerCase()}`), sources: [seedDoc] } as Record<string, any>;
    for (const l of course.lessons) {
      l.allowedCites = [];
      for (const b of l.blocks) b.cites = [];
      for (const q of l.quiz ?? []) q.cites = [];
    }
    const res = await importCourse(await creator(), course);
    expect(res.status).toBe(409);
    expect((await res.json<{ errors: { path: string }[] }>()).errors.map((e) => e.path)).toEqual([`sources.0.${field}`]);
  });
});

describe('the published course schema', () => {
  it('serves JSON Schema at a stable URL', async () => {
    const res = await app('/schema/course.v1.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('json');
    const schema = await res.json<{ properties: Record<string, unknown>; required: string[] }>();
    expect(Object.keys(schema.properties)).toEqual(['meta', 'sources', 'lessons']);
  });
});
