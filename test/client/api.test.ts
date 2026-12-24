import { afterEach, describe, expect, it, vi } from 'vitest';
import { listCourseFlags, postFlag, refusedWith } from '~/client/study/api';
import type { NewFlag } from '~/domain/study';

afterEach(() => vi.unstubAllGlobals());

const flag = { lesson: 'c/v1/one', target: { kind: 'block', block: 'intro' }, kind: 'other', note: 'n' } as NewFlag;
const reply = (status: number, body: unknown) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

describe('a call that never completed', () => {
  it('is its own failure, with no HTTP status to mistake for a real one', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    const r = await listCourseFlags('c');
    expect(r).toMatchObject({ ok: false, kind: 'unreachable' });
    expect(r).not.toHaveProperty('status');
    expect(r.ok === false && r.message).toMatch(/connection/i);
    expect(refusedWith(r, 401)).toBe(false);
  });

  it('is told apart from a refusal by the server', async () => {
    reply(401, 'Sign in.');
    const r = await postFlag(flag);
    expect(r).toMatchObject({ ok: false, kind: 'refused', status: 401 });
    expect(refusedWith(r, 401)).toBe(true);
    expect(refusedWith(r, 409)).toBe(false);
  });
});

describe('postFlag', () => {
  it('reads duplicate from the body, whatever the status', async () => {
    reply(201, { id: 'a', duplicate: false });
    expect(await postFlag(flag)).toMatchObject({ ok: true, value: { id: 'a', duplicate: false } });
    reply(200, { id: 'a', duplicate: true });
    expect(await postFlag(flag)).toMatchObject({ ok: true, value: { id: 'a', duplicate: true } });
    reply(200, { id: 'a', duplicate: false });
    expect(await postFlag(flag)).toMatchObject({ ok: true, value: { id: 'a', duplicate: false } });
  });
});
