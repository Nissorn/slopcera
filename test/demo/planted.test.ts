import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appEnv } from '~/env';
import { runStatements } from '~/store';
import { DEMO_USER, localLogin, plantedDraftStatements } from '../../scripts/lib/demo-draft-sql';
import { plantedClaimIds } from '../../scripts/lib/planted-check';
import { seedCourses } from '../../seed';
import { plantedDraft, plantedPlan } from '../../seed/demo/planted';
import { fakeDecisions } from '../fakes/decisions';
import { check, editBlock, get, html, lessonPath, publish } from '../http/creator';
import { attr, page, scan } from '../http/page';
import { app } from '../support';

// The plan names a course, a lesson, and blocks; everything else here is read from the planted draft.
const planted = plantedDraft(seedCourses().find((c) => c.meta.slug === plantedPlan().course)!);
const SLUG = planted.draft.meta.slug;
const LESSON = planted.draft.lessons[0]!.slug;
const here = lessonPath(SLUG, LESSON);
const blocks = planted.draft.lessons[0]!.blocks;
const PROSE = blocks.find((b) => b.planted && b.kind === 'prose')!;
const EQUATION = blocks.find((b) => b.planted && b.kind === 'equation')!;
// The claim ids and the restore buttons come in the order the blocks sit in the lesson, which the page lists them in.
const PLANTED_CLAIMS = plantedClaimIds(planted);
const [SENTENCE_CLAIM] = PLANTED_CLAIMS.filter((c) => !c.endsWith('#eq'));
const [EQUATION_CLAIM] = PLANTED_CLAIMS.filter((c) => c.endsWith('#eq'));
const IN_PAGE_ORDER = blocks.filter((b) => b.planted).map((b) => b.id);
const pageOf = (b: (typeof blocks)[number]) => planted.draft.sources.flatMap((s) => s.chunks).find((c) => c.id === b.cites[0])!.page;

let judge: ReturnType<typeof fakeDecisions>;
let sid: string;
let modelCalls: number;

const recordings = import.meta.glob<{ key: string; kind: string; lessonId: string | null; responseJson: string; model: string }[]>('../../seed/recorded/*-planted.json', { eager: true, import: 'default' });

// Loads what `npm run record:planted` saved, the way the database seeding does. A stale recording fails these tests.
async function loadRecording() {
  const rows = recordings[`../../seed/recorded/${SLUG}.json`];
  expect(rows, `run npm run record:planted: seed/recorded/${SLUG}.json is missing`).toBeDefined();
  await env.DB.batch(
    rows!.map((r) =>
      env.DB.prepare(`INSERT INTO ai_cache (key, kind, lesson_id, response_json, model, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 0) ON CONFLICT(key) DO NOTHING`).bind(r.key, r.kind, r.lessonId, r.responseJson, r.model),
    ),
  );
}

async function resetDraft() {
  const login = await localLogin(Date.now());
  await runStatements(env.DB, [...login.statements, ...plantedDraftStatements(planted, DEMO_USER.id)]);
  sid = login.cookie;
}

// The fake only counts: any request that reaches it is a model call the demo must not make.
beforeAll(async () => {
  judge = fakeDecisions();
  await env.DB.prepare(`DELETE FROM ai_cache`).run();
  await loadRecording();
  modelCalls = judge.requests.length;
});
beforeEach(resetDraft);
afterEach(() => {
  expect(judge.requests.length, 'the demo made a model call').toBe(modelCalls);
});

const rows = async () => scan(await html(here, sid), '.frow', ['data-claim', 'data-status']);
const statuses = async () => Object.fromEntries((await rows()).map((r) => [r.attrs['data-claim'], r.attrs['data-status']]));
const plantedRows = async () => (await rows()).filter((r) => r.text.includes('Planted for the demo')).map((r) => r.attrs['data-claim']);
const restoreButtons = async () => attr(await html(here, sid), 'form.block-restore', 'data-block');
const lessonState = async () => attr(await html(here, sid), '[data-lesson-state]', 'data-lesson-state');
const publishDisabled = async () => attr(await html(`/create/${SLUG}/`, sid), '#pub', 'disabled');

/** Posts each Restore original form as the browser would: its hidden block and text fields to the blocks route. */
async function restore(...ids: string[]) {
  const body = await html(here, sid);
  const shown = await attr(body, 'form.block-restore', 'data-block');
  const texts = await attr(body, 'form.block-restore input[name="text"]', 'value');
  for (const id of ids) expect((await editBlock(sid, SLUG, LESSON, id, texts[shown.indexOf(id)]!)).status).toBe(303);
}

describe('the planted-error demo with DEMO_MODE on and no provider keys', () => {
  it('runs with the keys removed', () => {
    const app = appEnv(env);
    expect(app.demoMode).toBe(true);
    expect(() => app.secret('GEMINI_API_KEY')).toThrow('not set');
    expect(() => app.secret('OPENROUTER_API_KEY')).toThrow('not set');
  });

  it('opens the draft with the planted rows and blocks labelled before any check', async () => {
    expect(await plantedRows()).toEqual(PLANTED_CLAIMS);
    expect(await restoreButtons()).toEqual(IN_PAGE_ORDER);
    expect(Object.values(await statuses()).every((s) => s === 'unchecked')).toBe(true);
  });

  it('offers no recompile, which would need a live model', async () => {
    expect((await attr(await html(here, sid), 'form.recompile-form button', 'disabled')).length).toBe(1);
  });

  it('gives a new take none of the last take\'s progress', async () => {
    await env.DB.prepare(`INSERT INTO enrollment (user_id, course_id, pace_json, started_at) VALUES (?1, ?2, '{"kind":"per-week","lessons":3}', 0)`).bind(DEMO_USER.id, plantedPlan().course).run();
    await resetDraft();
    const left = await env.DB.prepare(`SELECT COUNT(*) AS n FROM enrollment WHERE user_id = ?1`).bind(DEMO_USER.id).first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it('flags the planted equation and sentence red beside their source passages, and refuses to publish', async () => {
    expect((await check(sid, SLUG, LESSON)).status).toBe(303);
    const flagged = (await rows()).filter((r) => r.attrs['data-status'] === 'contradicted');
    expect(flagged.map((r) => r.attrs['data-claim'])).toEqual(PLANTED_CLAIMS);
    const pages = new Map([[SENTENCE_CLAIM, pageOf(PROSE)], [EQUATION_CLAIM, pageOf(EQUATION)]]);
    for (const r of flagged) {
      expect(r.text).toContain('Planted for the demo');
      expect(r.text).toContain(`page ${pages.get(r.attrs['data-claim']!)}`);
    }
    const others = Object.entries(await statuses()).filter(([claim]) => !flagged.some((f) => f.attrs['data-claim'] === claim));
    expect(others.length).toBeGreaterThan(0);
    expect(others.every(([, status]) => status === 'supported' || status === 'verbatim')).toBe(true);

    const refused = await publish(sid, SLUG);
    expect(refused.status).toBe(409);
    expect(await attr(await refused.text(), '[data-blocker]', 'data-blocker')).toContain('contradicted');
    expect(await publishDisabled()).toEqual(['']);
  });

  it('restores both blocks, re-checks, passes, and publishes', async () => {
    await check(sid, SLUG, LESSON);
    await restore(PROSE.id, EQUATION.id);
    expect(await plantedRows()).toEqual([]);
    expect(await restoreButtons()).toEqual([]);
    expect(await lessonState()).toEqual(['stale']);

    await check(sid, SLUG, LESSON);
    const after = await statuses();
    expect(after[SENTENCE_CLAIM!]).toBe('supported');
    expect(after[EQUATION_CLAIM!]).toBe('verbatim');
    expect(Object.values(after).every((s) => s === 'supported' || s === 'verbatim')).toBe(true);
    expect(await publishDisabled()).toEqual([null]);

    const done = await publish(sid, SLUG);
    expect(done.status).toBe(303);
    expect(done.headers.get('location')).toBe(`/courses/${SLUG}/`);
    expect((await page(`/courses/${SLUG}/`)).status).toBe(200);
  });

  it('keeps the other planted block flagged when only one is restored, in either order', async () => {
    await restore(EQUATION.id);
    await check(sid, SLUG, LESSON);
    expect(await statuses()).toMatchObject({ [SENTENCE_CLAIM!]: 'contradicted', [EQUATION_CLAIM!]: 'verbatim' });
    expect(await plantedRows()).toEqual([SENTENCE_CLAIM]);

    await resetDraft();
    await restore(PROSE.id);
    await check(sid, SLUG, LESSON);
    expect(await statuses()).toMatchObject({ [SENTENCE_CLAIM!]: 'supported', [EQUATION_CLAIM!]: 'contradicted' });
    expect(await plantedRows()).toEqual([EQUATION_CLAIM]);
    expect((await publish(sid, SLUG)).status).toBe(409);
  });

  it('reads the same saved answer after the form changes the line endings and edges of the text', async () => {
    const original = PROSE.planted!.original;
    expect((await editBlock(sid, SLUG, LESSON, PROSE.id, `\r\n  ${original.replaceAll('\n', '\r\n')}  \r\n`)).status).toBe(303);
    await restore(EQUATION.id);
    await check(sid, SLUG, LESSON);
    expect((await statuses())[SENTENCE_CLAIM!]).toBe('supported');
    expect(await plantedRows()).toEqual([]);
  });

  it('says a new edit is not available offline and stores no check for it', async () => {
    await editBlock(sid, SLUG, LESSON, PROSE.id, 'This sentence was never recorded.');
    const res = await check(sid, SLUG, LESSON);
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('not available offline');
    expect(await lessonState()).toEqual(['unchecked']);
  });

  it('starts the take again after a publish: the course is a draft with the planted text and no check', async () => {
    await check(sid, SLUG, LESSON);
    await restore(PROSE.id, EQUATION.id);
    await check(sid, SLUG, LESSON);
    expect((await publish(sid, SLUG)).status).toBe(303);

    await resetDraft();
    expect((await page(`/courses/${SLUG}/`)).status).toBe(404);
    expect(await plantedRows()).toEqual(PLANTED_CLAIMS);
    expect(await lessonState()).toEqual(['unchecked']);
    expect(await publishDisabled()).toEqual(['']);
  });

  it('gives a cookie that signs in, and the remote statements never create a user or a session', async () => {
    expect((await get(here, sid)).status).toBe(200);
    expect((await app(here)).headers.get('location')).toMatch(/^\/signin/);
    const remote = plantedDraftStatements(planted, 'a-real-user').map((s) => s.sql).join('\n');
    expect(remote).not.toMatch(/INTO (user|session)\b/);
  });
});
