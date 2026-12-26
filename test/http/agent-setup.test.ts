import { describe, expect, it } from 'vitest';
import skill from '../../skills/slopsera-course/SKILL.md?raw';
import { seedCourse } from '../../seed';
import { fakeGoogle } from '../fakes/google';
import { app, signIn } from '../support';
import { html, importAs, lessonPath } from './creator';
import { page, scan } from './page';

const slug = seedCourse('gradient-descent-primer')!.meta.slug;
const guide = (name: string, origin = 'http://example.com') => app(`${origin}/agent/${name}.md`);
const read = async (name: string, origin?: string) => (await guide(name, origin)).text();
const everyGuide = async (origin?: string) => (await Promise.all(['setup', 'ask', 'write', 'video'].map((n) => read(n, origin)))).join('\n');

describe('the setup instructions an agent reads', () => {
  it('are Markdown that carry the origin they were read from, and no token', async () => {
    for (const origin of ['http://example.com', 'https://slopsera.example']) {
      for (const name of ['setup', 'ask', 'write', 'video']) {
        const res = await guide(name, origin);
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toContain('text/markdown');
        expect(await res.text()).toContain(origin);
      }
      const text = await everyGuide(origin);
      expect(text).toContain(`${origin}/mcp`);
      expect(text).toContain(`${origin}/agent/course.mjs`);
      expect(text).toContain(`${origin}/agent/SKILL.md`);
      expect(text).toContain(`${origin}/agent/slopsera-vid.tar.gz`);
      expect(text).toContain(`${origin}/account#tokens`);
      expect(text).not.toMatch(/slop_[A-Za-z0-9_-]{8}/);
    }
    expect(await everyGuide()).not.toContain('slopsera.example');
    expect((await guide('nothing')).status).toBe(404);
    expect((await guide('constructor')).status).toBe(404);
  });

  it('show all three choices first, and keep what each one needs in its own guide', async () => {
    const menu = await read('setup');
    for (const choice of ['Ask questions', 'Write a course', 'Make a video']) expect(menu).toContain(choice);
    for (const name of ['ask', 'write', 'video']) expect(menu).toContain(`http://example.com/agent/${name}.md`);
    // An agent that reads a requirement before asking hides the choice it thinks it cannot do.
    expect(menu).not.toMatch(/Apple|node --version|Darwin|token --server/);
  });

  it('give a bundle address and a course list request that work without a token', async () => {
    const text = await read('ask');

    const listing = text.match(/curl -s (\S+\/mcp) .*-d '(\{.*\})'/);
    expect(listing).not.toBeNull();
    const reply = await app(new URL(listing![1]!).pathname, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: listing![2]!,
    });
    expect(reply.status).toBe(200);
    expect(await reply.text()).toContain(slug);

    const bundle = text.match(/curl -fsSL (\S+\/api\/courses\/<slug>\/bundle\.md)/);
    expect(bundle).not.toBeNull();
    const download = await app(new URL(bundle![1]!.replace('<slug>', slug)).pathname);
    expect(download.status).toBe(200);
    expect(await download.text()).toContain('[chunk');
  });

  it('name the same install path the skill and the pages use', async () => {
    expect(await read('write')).toContain('$HOME/.slopsera/course.mjs');
    expect(skill).toContain('$HOME/.slopsera/course.mjs');
  });
});

describe('the files the setup downloads', () => {
  it('serve the skill exactly as it is in the repository', async () => {
    const res = await app('/agent/SKILL.md');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(skill);
  });

  it('serve the course tool as one JavaScript module', async () => {
    const res = await app('/agent/course.mjs');
    expect(res.status).toBe(200);
    const code = await res.text();
    expect(code.length).toBeGreaterThan(100_000);
    expect(code).not.toMatch(/^import[^;]*from\s*["'](?!node:)/m);
  });

  it('serve the lesson video skill as a gzip archive', async () => {
    const res = await app('/agent/slopsera-vid.tar.gz');
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    expect(bytes.length).toBeGreaterThan(5_000);
  });
});

describe('the pages that offer the setup prompt', () => {
  it('show it on the Creator page, with the manual steps folded away', async () => {
    const sid = await signIn(fakeGoogle().person());
    const { html } = await page('/create/', { headers: { cookie: sid } });
    const [prompt] = await scan(html, '#agent-prompt');
    expect(prompt!.text).toContain('http://example.com/agent/setup.md');
    expect(prompt!.text).not.toContain('slop_');
    const [steps] = await scan(html, 'details.agent-steps', ['open']);
    expect(steps!.attrs.open).toBeNull();
    expect(steps!.text).toContain('token --server http://example.com/mcp');
  });

  it('puts a copy-prompt button for a lesson video next to the Video link field', async () => {
    const sid = await signIn(fakeGoogle().person());
    await importAs(sid, 'vid-prompt');
    const text = await html(lessonPath('vid-prompt', 'one'), sid);
    expect(await scan(text, 'button[data-copy="#video-prompt"]')).toHaveLength(1);
    const [prompt] = await scan(text, '#video-prompt');
    expect(prompt!.text).toContain('http://example.com/agent/setup.md');
    expect(prompt!.text).toContain('http://example.com/courses/vid-prompt/one/');
  });
});
