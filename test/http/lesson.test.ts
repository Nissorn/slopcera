import { describe, expect, it } from 'vitest';
import { chunkIndex } from '~/domain';
import { href } from '~/reader';
import { seedCourses } from '../../seed';
import { attr, page, scan } from './page';

const [fixture] = seedCourses();
const slug = fixture!.meta.slug;
const [first, second, third] = fixture!.lessons;
const firstUrl = href(slug, first!.slug);
const chunks = chunkIndex(fixture!);

describe('lesson pages', () => {
  it('are served for every seeded lesson and 404 for any other', async () => {
    for (const l of fixture!.lessons) expect((await page(href(slug, l.slug))).status, l.slug).toBe(200);
    expect((await page(href(slug, 'no-such-lesson' as never))).status).toBe(404);
  });

  it('show the lesson title, its position, and a link to every lesson in the course', async () => {
    const { html } = await page(href(slug, second!.slug));
    expect((await scan(html, 'h1')).map((h) => h.text)).toEqual([second!.title]);
    expect((await scan(html, '.lesson-position'))[0]?.text).toBe(`Lesson 2 of ${fixture!.lessons.length}`);
    expect(await attr(html, '.modules ol a', 'href')).toEqual(fixture!.lessons.map((l) => href(slug, l.slug)));
    expect(await attr(html, '.modules a[aria-current]', 'href')).toEqual([href(slug, second!.slug)]);
  });

  it('list each prerequisite lesson with a link', async () => {
    const { html } = await page(href(slug, third!.slug));
    expect(await attr(html, '.prereqs a', 'href')).toEqual(third!.prerequisites.map((p) => href(slug, p)));
    const none = await page(firstUrl);
    expect(await scan(none.html, '.prereqs')).toEqual([]);
  });

  it('leave math for the browser: TeX in data-tex, and no KaTeX markup from the server', async () => {
    const { html } = await page(firstUrl);
    const tex = await attr(html, '[data-tex]', 'data-tex');
    expect(tex).toContain('x_{k+1} = x_k - \\eta \\nabla f(x_k)');
    expect(tex, 'inline math in prose').toContain('\\eta');
    expect(await attr(html, '.block [data-tex-display]', 'data-tex')).toEqual(['x_{k+1} = x_k - \\eta \\nabla f(x_k)']);
    expect(html).not.toContain('class="katex"');
  });

  it('link each cited sentence to the chunk popover that shows its page number', async () => {
    const { html } = await page(firstUrl);
    const buttons = await scan(html, 'button.cite', ['popovertarget']);
    expect(buttons.length, 'cited sentences have a button').toBeGreaterThan(0);
    const popovers = await scan(html, '[popover]', ['id', 'data-page']);
    for (const b of buttons) {
      const target = popovers.find((p) => p.attrs.id === b.attrs.popovertarget);
      expect(target, b.attrs.popovertarget!).toBeDefined();
      const chunkId = b.attrs.popovertarget!.replace(/^src-/, '') as never;
      const page = String(chunks.get(chunkId)!.chunk.page);
      expect(target!.attrs['data-page']).toBe(page);
      expect(b.text, 'button text shows the page').toBe(`p. ${page}`);
    }
    const intro = popovers.find((p) => p.attrs.id === `src-${first!.blocks[0]!.cites[0]}`);
    expect(intro?.text).toContain('Gradient descent is an iterative method');
  });

  it('mark a sentence with no citation differently from a verified one, and show why an accepted one is kept', async () => {
    const lesson1 = await page(firstUrl);
    const claims = await scan(lesson1.html, '.claim', ['data-claim', 'data-status']);
    const status = (id: string) => claims.find((c) => c.attrs['data-claim'] === id)?.attrs['data-status'];
    expect(status('intro#s0')).toBe('supported');
    expect(status('aside#s0')).toBe('unsupported');
    expect((await scan(lesson1.html, '#b-intro button.cite')).length, 'a cited block has buttons').toBeGreaterThan(0);
    expect(await scan(lesson1.html, '#b-aside button.cite'), 'an uncited block has none').toEqual([]);

    const lesson2 = await page(href(slug, second!.slug));
    expect((await scan(lesson2.html, '.claim[data-claim="start#s0"]', ['data-status']))[0]?.attrs['data-status']).toBe('accepted');
    expect((await scan(lesson2.html, '.accepted-note'))[0]?.text).toContain('Accepted by the creator');
  });

  it('show the equation chip, including a derived equation that no source states', async () => {
    const lesson1 = await page(firstUrl);
    expect((await scan(lesson1.html, '.chip'))[0]?.text).toBe('Verbatim · page 2');
    const lesson2 = await page(href(slug, second!.slug));
    expect((await scan(lesson2.html, '.chip')).map((c) => c.text)).toEqual(['Verbatim · page 3', 'Derived · unverified']);
  });

  it('render code with highlighting and a copy button', async () => {
    const { html } = await page(firstUrl);
    const [block] = await scan(html, '.code-block', ['data-lang']);
    expect(block?.attrs['data-lang']).toBe('python');
    expect((await scan(html, '.code-block button.copy'))[0]?.text).toBe('Copy');
    expect(await scan(html, '.code-block pre.astro-code span[style]')).not.toHaveLength(0);
    expect((await scan(html, '.code-block pre'))[0]?.text).toContain('x = x - eta * grad(x)');
  });

  it('ship feedback for every option of every question, with each misconception link pointing at a block on the page', async () => {
    const { html } = await page(firstUrl);
    const q = first!.quiz[0]!;
    const options = await scan(html, `#q-${q.id} input[type=radio]`, ['value']);
    expect(options.map((o) => o.attrs.value)).toEqual(['A', 'B', 'C', 'D']);

    const feedback = await scan(html, `#q-${q.id} .feedback`, ['data-for', 'data-kind']);
    expect(feedback.map((f) => [f.attrs['data-for'], f.attrs['data-kind']])).toEqual(
      q.options.map((o) => [o.id, o.id === q.correct ? 'correct' : 'misconception']),
    );
    const correct = feedback.find((f) => f.attrs['data-kind'] === 'correct')!;
    expect(correct.text).toContain('moves where');

    const blocks = await attr(html, 'section.block', 'id');
    const links = await scan(html, `#q-${q.id} .feedback[data-kind="misconception"] a`, ['href']);
    expect(links).toHaveLength(3);
    for (const [i, link] of links.entries()) {
      const wrong = q.options.filter((o) => o.id !== q.correct)[i]!;
      expect(link.attrs.href).toBe(`#b-${wrong.misconception!.block}`);
      expect(blocks).toContain(link.attrs.href!.slice(1));
    }
    const notes = await scan(html, `#q-${q.id} .feedback[data-kind="misconception"] strong`);
    expect(notes.map((n) => n.text)).toEqual(Array(3).fill('Likely misconception:'));
  });

  it('can show quiz feedback with no script that talks to the network', async () => {
    const { html } = await page(firstUrl);
    const inline = await scan(html, 'script:not([src])', ['type']);
    expect(inline.every((s) => s.attrs.type === 'application/json'), 'inline scripts are data only').toBe(true);
    const srcs = (await attr(html, 'script[src]', 'src')) as string[];
    expect(srcs.length).toBeGreaterThan(0);
    for (const src of srcs) {
      const { html: js } = await page(src);
      expect(js, src).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/);
    }
  });

  it('link to the previous and next lesson', async () => {
    const { html } = await page(href(slug, second!.slug));
    expect(await attr(html, '.pager a[rel=prev]', 'href')).toEqual([href(slug, first!.slug)]);
    expect(await attr(html, '.pager a[rel=next]', 'href')).toEqual([href(slug, third!.slug)]);
  });
});
