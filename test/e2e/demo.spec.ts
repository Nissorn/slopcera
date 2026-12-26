import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { E2E } from './env';

// The demo script, in a real browser, against the built Worker with DEMO_MODE on and no provider key. The course, lesson,
// highlight, and planted edits come from the files under seed/, so the test follows them when the seed changes.

const read = <T>(path: string): T => JSON.parse(readFileSync(join(import.meta.dirname, '../..', path), 'utf8')) as T;

interface Option { id: string; text: string; misconception: { note: string; block: string } | null }
interface Quiz { id: string; stem: string; options: Option[]; correct: string }
interface SeedCourse {
  meta: { slug: string; title: string };
  sources: { title: string; chunks: { id: string }[] }[];
  lessons: { slug: string; title: string; quiz: Quiz[]; blocks: { id: string; kind: string }[] }[];
}
const highlights = read<{ course: string; lesson: string; text: string }[]>('seed/demo/highlights.json');
const planted = read<{ course: string; lesson: string; edits: { block: string; text: string }[] }>('seed/demo/planted.json');

const HIGHLIGHT = highlights[0]!;
const COURSE = read<SeedCourse>(`seed/courses/${HIGHLIGHT.course}.json`);
const LESSON = COURSE.lessons.find((l) => l.slug === HIGHLIGHT.lesson)!;
const PLANTED_COURSE = read<SeedCourse>(`seed/courses/${planted.course}.json`);
const PLANTED_SLUG = `${planted.course}-planted`;
const PLANTED_LESSON = `/create/${PLANTED_SLUG}/${planted.lesson}/`;
const QUESTION = LESSON.quiz.find((q) => q.options.some((o) => o.misconception))!;
const WRONG = QUESTION.options.find((o) => o.misconception)!;
const lessonUrl = `/courses/${COURSE.meta.slug}/${LESSON.slug}/`;

const SHOTS = E2E.shotsDir;
rmSync(SHOTS, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });
let shotNumber = 0;
const shot = async (page: Page, name: string, ...widths: (1440 | 390)[]) => {
  await page.waitForLoadState('load');
  // Headless Chromium can leave the first full-page screenshot of a fresh page waiting for a frame that never comes.
  await page.evaluate(() => new Promise((frame) => requestAnimationFrame(frame)));
  shotNumber++;
  for (const width of widths.length > 0 ? widths : [1440 as const]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    // docs/design.md: nothing scrolls sideways at 390 px.
    if (width === 390) expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} scrolls sideways at 390 px`).toBeLessThanOrEqual(390);
    await page.screenshot({ path: join(SHOTS, `${String(shotNumber).padStart(2, '0')}-${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
};

/** Selects the first occurrence of `text` in the lesson article, even when it crosses inline elements. */
async function selectText(page: Page, text: string) {
  await page.evaluate((needle) => {
    const root = document.querySelector('article.lesson')!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest('.katex-mathml, .quiz, .feedback, .explain') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    const nodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
    const all = nodes.map((n) => n.data).join('');
    const at = all.indexOf(needle);
    if (at < 0) throw new Error(`"${needle}" is not in the lesson text`);
    const locate = (offset: number) => {
      let seen = 0;
      for (const n of nodes) {
        if (offset <= seen + n.data.length) return { node: n, offset: offset - seen };
        seen += n.data.length;
      }
      throw new Error('offset past the text');
    };
    const start = locate(at);
    const end = locate(at + needle.length);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  }, text);
}

const flaggedRows = (page: Page) => page.locator('.frow[data-status="contradicted"]');
const claimsOf = (rows: Locator) => rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-claim')));

test('the demo script runs from the catalog to the dashboard with no provider', async ({ page, context, request }) => {
  const blocked: string[] = [];
  const consoleErrors: string[] = [];
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    // docs/design.md loads Inter from Google Fonts. It gets an empty stylesheet, so the page falls back to system fonts, and
    // an aborted request there would stall full-page screenshots. Nothing else may leave the machine.
    if (url.origin === 'https://fonts.googleapis.com') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || !url.hostname) return route.continue();
    blocked.push(url.href);
    return route.abort();
  });
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));

  await test.step('browse the catalog without signing in', async () => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
    const cards = page.locator('a[href^="/courses/"]');
    await expect(cards.filter({ hasText: COURSE.meta.title })).toBeVisible();
    await shot(page, 'catalog');

    await cards.filter({ hasText: COURSE.meta.title }).click();
    await expect(page).toHaveURL(`/courses/${COURSE.meta.slug}/`);
    await expect(page.getByRole('heading', { level: 1, name: COURSE.meta.title })).toBeVisible();
    for (const l of COURSE.lessons) await expect(page.getByRole('link', { name: l.title }).first()).toBeVisible();
    await shot(page, 'course');
  });

  await test.step('sign in with the local demo session and enroll', async () => {
    await context.addCookies([{ name: 'sid', value: process.env.E2E_SESSION!.replace(/^sid=/, ''), url: E2E.baseURL }]);
    await page.reload();
    await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Enroll' }).click();
    await expect(page).toHaveURL(/\/courses\//);
    await expect(page.getByRole('button', { name: 'Enroll', exact: true })).toHaveCount(0);
  });

  await test.step('study a lesson', async () => {
    await page.goto(`/courses/${COURSE.meta.slug}/`);
    await page.getByRole('link', { name: LESSON.title }).first().click();
    await expect(page).toHaveURL(lessonUrl);
    await expect(page.getByRole('heading', { level: 1, name: LESSON.title })).toBeVisible();
    await expect(page.locator('section.block[data-block]')).toHaveCount(LESSON.blocks.length);
    if (LESSON.blocks.some((b) => b.kind === 'equation')) await expect(page.locator('.block-equation .katex').first()).toBeVisible();
    await shot(page, 'lesson');
  });

  await test.step('answer a quiz question wrong and follow the misconception link', async () => {
    const item = page.locator(`[data-quiz-item="${QUESTION.id}"]`);
    await item.scrollIntoViewIfNeeded();
    await item.locator('label.option', { hasText: WRONG.text.slice(0, 40) }).click();
    const feedback = item.locator(`.feedback[data-for="${WRONG.id}"]`);
    await expect(feedback).toBeVisible();
    await expect(feedback).toContainText('Likely misconception');
    await expect(feedback).toContainText(WRONG.misconception!.note.slice(0, 40));
    await shot(page, 'wrong-answer', 1440, 390);

    await feedback.getByRole('link', { name: /Review/ }).click();
    await expect(page).toHaveURL(new RegExp(`#b-${WRONG.misconception!.block}$`));
    await expect(page.locator(`#b-${WRONG.misconception!.block}:target`)).toBeVisible();
    await shot(page, 'misconception-target');
  });

  await test.step('highlight a phrase and read the cached explanation', async () => {
    await selectText(page, HIGHLIGHT.text);
    const explain = page.locator('.study-bar [data-act="explain"]');
    await expect(explain).toBeVisible();
    const answered = page.waitForResponse((r) => r.url().endsWith('/api/explain'));
    await explain.click();
    const reply = (await (await answered).json()) as { kind: string; cached?: boolean; md?: string; cites?: unknown[] };
    expect(reply).toMatchObject({ kind: 'answer', cached: true });
    expect(reply.cites!.length).toBeGreaterThan(0);

    const panel = page.locator('.explain');
    await expect(panel.locator('.ex-text')).toContainText(reply.md!.slice(0, 20).replace(/[*_`#]/g, ''));
    await expect(panel.locator('.ex-cites .cite, .ex-cites button').first()).toBeVisible();
    await expect(panel.locator('.ex-msg')).toHaveCount(0);
    await expect(panel).not.toContainText('offline');
    await expect(panel.locator('.ex-sub')).toContainText(HIGHLIGHT.text);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, 'explanation');

    // A phrase nobody saved an answer for says so, which also shows DEMO_MODE is on and nothing was sent.
    await panel.getByRole('button', { name: 'Close the explanation' }).click();
    await selectText(page, HIGHLIGHT.text.split(' ').slice(0, 2).join(' '));
    await page.locator('.study-bar [data-act="explain"]').click();
    await expect(page.locator('.explain .ex-msg')).toContainText(/offline|not available/i);
  });

  await test.step('open the planted draft, see the flags, restore, re-check, and publish', async () => {
    await page.goto('/create/');
    await page.getByRole('link', { name: new RegExp(PLANTED_COURSE.meta.title) }).click();
    await expect(page).toHaveURL(`/create/${PLANTED_SLUG}/`);
    // Opening the review page checks every lesson that has no fresh report, so the flags are there before any click.
    await expect(page.locator(`.review-lessons li[data-lesson-slug="${planted.lesson}"]`)).toHaveAttribute('data-state', 'fresh');
    await expect(page.locator('#pub')).toBeDisabled();
    await shot(page, 'planted-review-checked');

    await page.goto(PLANTED_LESSON);
    const labelled = page.locator('.frow', { hasText: 'Planted for the demo' });
    await expect(page.locator('form.block-restore')).toHaveCount(planted.edits.length);
    await expect(labelled.first()).toBeVisible();
    const plantedClaims = await claimsOf(labelled);
    await shot(page, 'planted-lesson-before-recheck');

    await page.getByRole('button', { name: 'Re-check this lesson' }).click();
    await expect(page).toHaveURL(PLANTED_LESSON);
    const flagged = flaggedRows(page);
    expect(await claimsOf(flagged)).toEqual(plantedClaims);
    await expect(flagged.first()).toContainText('Planted for the demo');
    await expect(flagged.first()).toContainText(/page \d+/);
    await shot(page, 'planted-flagged', 1440, 390);

    await page.goto(`/create/${PLANTED_SLUG}/`);
    await expect(page.locator('#pub')).toBeDisabled();
    await expect(page.locator('[data-blocker="contradicted"]').first()).toBeVisible();
    await shot(page, 'planted-publish-blocked');

    await page.goto(PLANTED_LESSON);
    for (let left = planted.edits.length; left > 0; left--) {
      await page.getByRole('button', { name: 'Restore original' }).first().click();
      await expect(page.locator('form.block-restore')).toHaveCount(left - 1);
    }
    await expect(page.getByText('Planted for the demo')).toHaveCount(0);
    await page.getByRole('button', { name: 'Re-check this lesson' }).click();
    await expect(flaggedRows(page)).toHaveCount(0);
    const statuses = await page.locator('.frow').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-status')));
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((s) => s === 'supported' || s === 'verbatim')).toBe(true);
    await shot(page, 'planted-restored');

    await page.goto(`/create/${PLANTED_SLUG}/`);
    await expect(page.locator('#pub')).toBeEnabled();
    await shot(page, 'planted-publish-ready', 1440, 390);
    await page.locator('#pub').click();
    await expect(page).toHaveURL(`/courses/${PLANTED_SLUG}/`);
    await expect(page.getByRole('heading', { level: 1, name: `Planted-error demo: ${PLANTED_COURSE.meta.title}` })).toBeVisible();
    await shot(page, 'planted-published');
  });

  const dashboard = async () => {
    await page.goto('/learning');
    const tile = page.locator('[data-tile="quiz"]');
    return { percent: await tile.locator('.num').innerText(), note: await tile.locator('.note').innerText() };
  };
  const before = await dashboard();
  await test.step('the dashboard counts the answer given in the browser', async () => {
    expect(before.note).toBe('1 answer');
    await shot(page, 'dashboard-before-agent');
  });

  let token = '';
  await test.step('mint an agent token on the account page', async () => {
    await page.goto('/account');
    await page.getByLabel('Label').fill('e2e agent');
    await page.getByRole('button', { name: 'Create token' }).click();
    token = await page.locator('#secret').inputValue();
    expect(token).toMatch(/^slop_/);
    await shot(page, 'token');
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await request.post('/mcp', {
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${token}` },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    expect(res.status()).toBe(200);
    const text = await res.text();
    const payload = res.headers()['content-type']?.includes('text/event-stream')
      ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).at(-1)!
      : text;
    const { result } = JSON.parse(payload) as { result: { isError?: boolean; structuredContent: any } };
    expect(result.isError ?? false, `${name} failed`).toBe(false);
    return result.structuredContent;
  };

  await test.step('an agent asks a question over MCP and gets cited passages', async () => {
    const chunkIds = new Set(COURSE.sources.flatMap((s) => s.chunks.map((c) => c.id)));
    const { passages } = await call('search_chunks', { course: COURSE.meta.slug, query: QUESTION.stem });
    expect(passages.length).toBeGreaterThan(0);
    for (const p of passages) {
      expect(chunkIds.has(p.chunkId), p.chunkId).toBe(true);
      expect(p.citation).toBe(`[${p.chunkId}, p. ${p.page}]`);
      expect(p.md.length).toBeGreaterThan(0);
    }
  });

  await test.step('the agent records a wrong answer and gets the misconception note', async () => {
    const got = await call('record_quiz_attempt', { course: COURSE.meta.slug, lesson: LESSON.slug, question: QUESTION.id, chosen: WRONG.id });
    expect(got).toMatchObject({ correct: false, chosen: WRONG.id, answer: QUESTION.correct, likelyMisconception: WRONG.misconception!.note });
  });

  await test.step('the dashboard counts the agent’s answer with the one from the browser', async () => {
    const after = await dashboard();
    expect(after.note).toBe('2 answers');
    expect(after.percent).toBe(before.percent);
    await expect(page.locator(`[data-course-slug="${COURSE.meta.slug}"] .facts`)).toContainText('Quiz 0%');
    await shot(page, 'dashboard-after-agent', 1440, 390);
  });

  await test.step('nothing left the machine', async () => {
    expect(blocked, 'requests to hosts other than localhost').toEqual([]);
    expect(consoleErrors).toEqual([]);
    const log = readFileSync(E2E.workerLog, 'utf8');
    expect(log).not.toMatch(/explain failed|returned HTTP|is not set|fetch failed/);
  });
});
