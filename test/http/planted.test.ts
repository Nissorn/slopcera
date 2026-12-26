import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDecisions } from '../fakes/decisions';
import { fakeGoogle } from '../fakes/google';
import { signIn } from '../support';
import { STEM, check, draftCourse, editBlock, html, importCourse, lessonPath, lessonStates } from './creator';
import { mcpOk, mintToken } from './mcp';
import { attr, scan } from './page';

let google: ReturnType<typeof fakeGoogle>;
beforeEach(async () => {
  google = fakeGoogle();
  fakeDecisions().script.quizzes.set(STEM, 'A');
  await env.DB.prepare(`DELETE FROM ai_cache`).run();
});
afterEach(() => vi.unstubAllGlobals());

const ORIGINAL = 'Gradient descent walks downhill. It needs a step size.';

function planted(slug: string) {
  const course = draftCourse(slug);
  course.lessons[0]!.blocks[0] = { ...course.lessons[0]!.blocks[0]!, md: 'Gradient descent walks uphill. It needs a step size.', planted: { original: ORIGINAL } } as never;
  return course;
}

const storedBlocks = async (slug: string) =>
  JSON.parse((await env.DB.prepare(`SELECT blocks_json FROM lesson WHERE id = ?1`).bind(`${slug}/v1/one`).first<{ blocks_json: string }>())!.blocks_json) as { id: string; planted?: unknown }[];
const restoreForms = async (sid: string, slug: string) => attr(await html(lessonPath(slug, 'one'), sid), 'form.block-restore', 'data-block');

describe('the planted field on a block', () => {
  it('is accepted by the import, stored on its block only, and labels the block until the text is restored', async () => {
    const sid = await signIn(google.person());
    expect((await importCourse(sid, planted('with-plant'))).status).toBe(201);
    expect(await storedBlocks('with-plant')).toMatchObject([{ id: 'intro', planted: { original: ORIGINAL } }, { id: 'update' }]);
    expect((await storedBlocks('with-plant'))[1]).not.toHaveProperty('planted');
    expect(await restoreForms(sid, 'with-plant')).toEqual(['intro']);
    expect((await scan(await html(lessonPath('with-plant', 'one'), sid), '.frow[data-claim="intro#s0"] [data-planted]')).map((f) => f.text)).toEqual(['Planted for the demo']);
    expect((await scan(await html(lessonPath('with-plant', 'one'), sid), '.frow[data-claim="intro#s1"] [data-planted]')).length, 'an unchanged sentence is not labelled').toBe(0);

    await editBlock(sid, 'with-plant', 'one', 'intro', ORIGINAL);
    expect((await storedBlocks('with-plant'))[0]).toMatchObject({ id: 'intro', md: ORIGINAL, planted: { original: ORIGINAL } });
    expect(await restoreForms(sid, 'with-plant')).toEqual([]);
    expect((await scan(await html(lessonPath('with-plant', 'one'), sid), '[data-planted]')).length).toBe(0);
  });

  it('is accepted from an MCP draft and from a replaced lesson, and is harmless to a check', async () => {
    const sid = await signIn(google.person());
    const token = await mintToken(sid);
    await mcpOk('create_draft_course', { course: planted('mcp-plant') }, token);
    expect(await restoreForms(sid, 'mcp-plant')).toEqual(['intro']);
    expect((await check(sid, 'mcp-plant', 'one')).status).toBe(303);
    expect((await lessonStates(sid, 'mcp-plant')).one).toBe('fresh');
  });

  it('leaves a course without it unchanged: no planted key is stored and nothing is labelled', async () => {
    const sid = await signIn(google.person());
    await importCourse(sid, draftCourse('no-plant'));
    expect((await storedBlocks('no-plant')).some((b) => 'planted' in b)).toBe(false);
    expect((await scan(await html(lessonPath('no-plant', 'one'), sid), '[data-planted]')).length).toBe(0);
    await check(sid, 'no-plant', 'one');
    expect((await lessonStates(sid, 'no-plant')).one).toBe('fresh');
  });

  it('refuses a planted field with no original text', async () => {
    const sid = await signIn(google.person());
    const bad = planted('bad-plant');
    Object.assign(bad.lessons[0]!.blocks[0]!, { planted: { original: '' } });
    expect((await importCourse(sid, bad)).status).toBe(400);
  });
});
