import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { runStatements } from '~/store';
import { DEMO_USER, localLogin } from '../../scripts/lib/demo-draft-sql';
import { html, importAs, lessonPath } from '../http/creator';
import { attr } from '../http/page';
import { app, form } from '../support';

let sid: string;

beforeAll(async () => {
  const login = await localLogin(Date.now());
  await runStatements(env.DB, login.statements);
  sid = login.cookie;
});

describe('compiling in demo mode, where no model can answer', () => {
  it('says so instead of offering the upload form', async () => {
    const page = await html('/create/new', sid);
    expect(page).toContain('Compiling needs a live model, so it is off in demo mode.');
    expect(await attr(page, '#compile', 'data-remaining')).toEqual([]);
  });

  it('refuses a compile request and spends none of the daily compiles', async () => {
    const res = await app('/api/create/compiles', {
      method: 'POST',
      headers: { cookie: sid, 'content-type': 'application/json', origin: 'http://example.com' },
      body: '{}',
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ errors: [{ message: 'Compiling needs a live model, so it is off in demo mode.' }] });
    const jobs = await env.DB.prepare(`SELECT COUNT(*) AS n FROM compile_job WHERE owner_user_id = ?1`).bind(DEMO_USER.id).first<{ n: number }>();
    expect(jobs!.n).toBe(0);
  });

  it('refuses a lesson recompile', async () => {
    await importAs(sid, 'offline-draft');
    const lesson = (await html('/create/offline-draft/', sid)).match(/\/create\/offline-draft\/([a-z0-9-]+)\//)![1]!;
    const res = await form(`${lessonPath('offline-draft', lesson)}recompile`, sid, {});
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('Compiling needs a live model, so it is off in demo mode.');
  });
});
