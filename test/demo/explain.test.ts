import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OFFLINE_MESSAGE } from '~/ai';
import { type ExplainResponse, anchorContent, lessonRowId, normalizeSelection, selectionInContent } from '~/domain';
import { appEnv } from '~/env';
import { runStatements } from '~/store';
import highlights from '../../seed/demo/highlights.json';
import { SEED_VERSION, seedCourse } from '../../seed';
import { seedCacheStatements } from '../../seed/cache';
import { fakeGoogle } from '../fakes/google';
import { form, json, signIn } from '../support';

// The demo has no AI provider: every model call must be answered from ai_cache, never sent anywhere.
const outbound = vi.fn(async (..._args: unknown[]) => new Response(null, { status: 503 }));
beforeEach(() => {
  outbound.mockClear();
  vi.stubGlobal('fetch', outbound);
});
afterEach(() => vi.unstubAllGlobals());

beforeAll(async () => {
  const rows = seedCacheStatements();
  for (let i = 0; i < rows.length; i += 40) await runStatements(env.DB, rows.slice(i, i + 40));
});

function request(h: (typeof highlights)[number], selection = h.text) {
  const course = seedCourse(h.course);
  const lesson = course.lessons.find((l) => l.slug === h.lesson)!;
  const text = normalizeSelection(selection)!;
  const block = lesson.blocks.find((b) => selectionInContent(text, anchorContent(lesson, { kind: 'block', block: b.id })!))!;
  return { lesson: lessonRowId(course.meta.slug as never, SEED_VERSION, lesson.slug), anchor: { kind: 'block', block: block.id }, text: selection };
}
const explain = async (cookie: string | null, body: unknown) => (await json('/api/explain', cookie, body)).json<ExplainResponse>();

describe('the demo with no provider key', () => {
  it('has no key to send', () => {
    const keys = env as unknown as Record<string, unknown>;
    expect([keys.GEMINI_API_KEY, keys.OPENROUTER_API_KEY]).toEqual(['', '']);
    expect(appEnv(env).demoMode).toBe(true);
  });

  it.each(highlights)('answers the scripted highlight "$text" in $lesson from the saved answers for a visitor who is not signed in', async (h) => {
    const answer = await explain(null, request(h));

    expect(answer).toMatchObject({ kind: 'answer', cached: true, background: seedCourse(h.course).meta.targetBackground });
    expect(answer.kind === 'answer' && answer.md.length).toBeGreaterThan(40);
    expect(answer.kind === 'answer' && answer.cites.length).toBeGreaterThan(0);
    expect(outbound).not.toHaveBeenCalled();
  });

  it('answers in the signed-in learner’s own background when that answer was saved', async () => {
    const h = highlights[0]!;
    const sid = await signIn(fakeGoogle().person());
    const asDefault = await explain(sid, request(h));
    await form('/account/background', sid, { background: 'physics' });
    const asPhysics = await explain(sid, request(h));

    expect(asDefault).toMatchObject({ kind: 'answer', cached: true });
    expect(asPhysics).toMatchObject({ kind: 'answer', cached: true, background: 'physics' });
    if (asPhysics.kind !== 'answer' || asDefault.kind !== 'answer') throw new Error('expected two answers');
    expect(asPhysics.md).not.toBe(asDefault.md);
    expect(outbound.mock.calls.filter(([url]) => !String(url).includes('google'))).toEqual([]);
  });

  it('says the answer is not available offline for a highlight nobody saved, and sends nothing', async () => {
    const h = highlights[0]!;
    const unscripted = request(h, 'the physical loss');

    const answer = await explain(null, unscripted);

    expect(answer).toMatchObject({ kind: 'unavailable', reason: 'offline', message: OFFLINE_MESSAGE });
    expect(outbound).not.toHaveBeenCalled();
  });
});
