import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { courseStatements, runStatements } from '~/store';
import { SEED_PUBLISHED_AT } from '../../seed';
import { fakeGoogle } from '../fakes/google';
import { signIn } from '../support';
import { course, lessons } from './learner';
import { mcp, mintToken } from './mcp';

afterEach(() => vi.restoreAllMocks());

describe('a tool that fails on the server', () => {
  const BROKEN = 'broken-report';

  beforeEach(async () => {
    const lessonsWithoutVerdicts = course.verification.lessons.map((l, i) => (i === 0 ? { ...l, claims: [] } : l));
    await runStatements(
      env.DB,
      courseStatements({
        kind: 'seed',
        course: { ...course, meta: { ...course.meta, slug: BROKEN as never }, verification: { ...course.verification, lessons: lessonsWithoutVerdicts } },
        version: 1,
        publishedAt: SEED_PUBLISHED_AT,
      }),
    );
  });

  it('answers with a plain message, and logs the failure without the caller\u2019s token', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const token = await mintToken(await signIn(fakeGoogle().person()));
    const r = await mcp('get_lesson', { course: BROKEN, lesson: lessons[0]!.slug }, token);

    expect(r.status).toBe(200);
    expect(r.result!.isError).toBe(true);
    expect(r.result!.content[0]!.text).toBe('Slopsera hit an error. Try again in a minute.');
    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls, (_k, v) => (v instanceof Error ? `${v.message}\n${v.stack}` : v))).not.toContain(token);
  });
});
