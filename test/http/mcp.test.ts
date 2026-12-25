import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGoogle } from '../fakes/google';
import { app, signIn } from '../support';
import { mcp, mcpList, mintToken, revokeAllTokens } from './mcp';

const TOOL_NAMES = [
  'list_courses',
  'get_course',
  'get_lesson',
  'search_chunks',
  'get_verification',
  'get_my_progress',
  'record_lesson_complete',
  'record_quiz_attempt',
  'add_note',
  'create_draft_course',
  'update_draft_lesson',
  'run_slop_check',
];
const TOKEN_TOOLS = TOOL_NAMES.slice(5);
const READ_ONLY = [...TOOL_NAMES.slice(0, 5), 'get_my_progress'];

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
});
afterEach(() => vi.unstubAllGlobals());

const tokenForNewUser = async () => mintToken(await signIn(google.person()));

describe('the tool list', () => {
  it('names the same twelve tools to every caller, and none publishes', async () => {
    const anonymous = await mcpList();
    const withToken = await mcpList(await tokenForNewUser());
    expect(anonymous.status).toBe(200);
    expect(anonymous.tools.map((t) => t.name)).toEqual(TOOL_NAMES);
    expect(withToken.tools.map((t) => t.name)).toEqual(TOOL_NAMES);
    expect(TOOL_NAMES.filter((n) => /publish/.test(n))).toEqual([]);
  });

  it('starts the description of every token tool with the token requirement', async () => {
    const { tools } = await mcpList();
    for (const t of tools) {
      expect(t.description.startsWith('Needs a personal MCP token.'), t.name).toBe(TOKEN_TOOLS.includes(t.name));
    }
  });

  it('marks the read tools read-only and the write tools not', async () => {
    const { tools } = await mcpList();
    for (const t of tools) expect(t.annotations?.readOnlyHint, t.name).toBe(READ_ONLY.includes(t.name));
  });

  it('points the draft tool at the course schema on the same origin', async () => {
    const { tools } = await mcpList();
    expect(tools.find((t) => t.name === 'create_draft_course')!.description).toContain('http://example.com/schema/course.v1.json');
  });

  it('describes search_chunks as returning citations the agent must cite, with limit 5 by default and 10 at most', async () => {
    const tool = (await mcpList()).tools.find((t) => t.name === 'search_chunks')!;
    expect(tool.description).toContain('citation');
    expect(tool.description).toContain('[abcdef12-p3-c0, p. 3]');
    expect(tool.inputSchema.properties!.limit).toMatchObject({ default: 5, maximum: 10 });
  });

  it('has no publish tool to call', async () => {
    const r = await mcp('publish_course', { course: 'anything' }, await tokenForNewUser());
    expect(r.status).toBe(200);
    expect(r.result).toBeNull();
    expect(r.error?.message).toContain('publish_course');
  });
});

describe('a token that cannot act', () => {
  const calls: [string, Record<string, unknown>][] = [
    ['list_courses', {}],
    ['record_lesson_complete', { course: 'gradient-descent-primer', lesson: 'momentum' }],
  ];

  it.each([
    ['malformed', 'not a bearer token'],
    ['unknown', `Bearer slop_${'A'.repeat(43)}`],
    ['not shaped like a token', 'Bearer abc'],
  ])('answers 401 to every call when the token is %s', async (_label, header) => {
    for (const [name, args] of calls) {
      const r = await mcp(name, args, header);
      expect(r.status, name).toBe(401);
      expect(r.wwwAuthenticate, name).toMatch(/^Bearer error="invalid_token", error_description="[^"]+"$/);
    }
    expect((await mcpList(header)).status).toBe(401);
  });

  it('names the reason for a malformed and for an unknown token', async () => {
    expect((await mcp('list_courses', {}, 'Basic abc')).wwwAuthenticate).toContain('Use Authorization: Bearer <token>.');
    expect((await mcp('list_courses', {}, `Bearer slop_${'A'.repeat(43)}`)).wwwAuthenticate).toContain('Unknown token.');
  });

  it('answers 401 to a token revoked on the account page, for a read and for a write', async () => {
    const sid = await signIn(google.person());
    const token = await mintToken(sid);
    expect((await mcp('list_courses', {}, token)).status).toBe(200);
    await revokeAllTokens(sid);
    for (const [name, args] of calls) {
      const r = await mcp(name, args, token);
      expect(r.status, name).toBe(401);
      expect(r.wwwAuthenticate, name).toContain('This token was revoked.');
    }
  });

  it('never reads the session cookie', async () => {
    const sid = await signIn(google.person());
    const res = await app('/mcp', {
      method: 'POST',
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', cookie: sid },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_my_progress', arguments: {} } }),
    });
    expect(await res.text()).toContain('/account#tokens');
  });
});

describe('a call with no token', () => {
  const ARGS: Record<string, Record<string, unknown>> = {
    get_my_progress: {},
    record_lesson_complete: { course: 'gradient-descent-primer', lesson: 'momentum' },
    record_quiz_attempt: { course: 'gradient-descent-primer', lesson: 'what-is-gradient-descent', question: 'direction', chosen: 'B' },
    add_note: { course: 'gradient-descent-primer', lesson: 'momentum', md: 'hello' },
    create_draft_course: { course: {} },
    update_draft_lesson: { course: 'some-draft', lesson: 'one', blocks: [{ id: 'a', kind: 'prose', cites: [], md: 'Hi.' }] },
    run_slop_check: { course: 'some-draft', lesson: 'one' },
  };

  it.each(TOKEN_TOOLS)('refuses %s and says where to get a token', async (name) => {
    const r = await mcp(name, ARGS[name]!);
    expect(r.status).toBe(200);
    expect(r.result!.isError).toBe(true);
    expect(r.result!.content[0]!.text).toContain('http://example.com/account#tokens');
  });

  it('writes nothing', async () => {
    const count = async () =>
      JSON.stringify(
        (await env.DB.batch(['progress', 'quiz_attempt', 'personal_item', 'enrollment', 'course'].map((t) => env.DB.prepare(`SELECT count(*) AS n FROM ${t}`)))).map((r) => r.results),
      );
    const before = await count();
    for (const name of TOKEN_TOOLS) await mcp(name, ARGS[name]!);
    expect(await count()).toBe(before);
  });
});
