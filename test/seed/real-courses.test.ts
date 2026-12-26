import { describe, expect, it } from 'vitest';
import { EXPLAINER_PROMPT_VERSION } from '~/ai';
import { Background, type CourseId, lessonRowId, normalizeSelection, summarize } from '~/domain';
import highlights from '../../seed/demo/highlights.json';
import { SEED_VERSION, seedCourse } from '../../seed';
import { seedCacheStatements } from '../../seed/cache';
import { page, scan } from '../http/page';

const REAL = [
  { slug: 'pinns-trivial-solutions', license: 'CC-BY-SA-4.0', url: 'https://arxiv.org/abs/2112.05620', authors: 'Leiteritz & Pflüger' },
  { slug: 'stock-prices-geometric-brownian-motion', license: 'CC-BY-4.0', url: 'https://arxiv.org/abs/2403.13192', authors: 'Quayesam, Lotsi & Mettle' },
];

const sha256Hex = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

describe.each(REAL)('seed course $slug', ({ slug, license, url, authors }) => {
  const course = seedCourse(slug);

  it('names its source with authors, link, and license so the credit shows in the reader', () => {
    const [source] = course.sources;
    expect(source).toMatchObject({ license, url });
    expect(source!.title).toContain(authors);
  });

  it('shows the credit on the course page: title with authors, a link to the paper, and the license', async () => {
    const { status, html } = await page(`/courses/${slug}/`);
    expect(status).toBe(200);
    const [credit] = await scan(html, 'span.license');
    const [link] = await scan(html, 'a[href^="https://arxiv.org"]', ['href']);
    expect(link!.attrs.href).toBe(url);
    expect(link!.text.replaceAll('&amp;', '&')).toContain(authors);
    expect(credit!.text).toBe(`(${license})`);
  });

  it('is fully verified: nothing contradicted, every unsupported sentence accepted with a reason, every quiz key agreed', () => {
    const lessons = course.verification.lessons;
    expect(summarize(lessons)).toMatchObject({ contradicted: 0, quizDisagreements: 0 });
    for (const l of lessons) {
      expect(l.codeChecks, l.lesson).toEqual([]);
      for (const c of l.claims) expect(c.label === 'unsupported' ? c.accepted : true, c.claimId).toBeTruthy();
    }
    expect(course.lessons.length).toBeGreaterThanOrEqual(3);
    expect(course.verification.judge).not.toBeNull();
  });

  it('gives every wrong quiz option a misconception note', () => {
    for (const q of course.lessons.flatMap((l) => l.quiz)) for (const o of q.options) expect(o.misconception === null, `${q.id} ${o.id}`).toBe(o.id === q.correct);
  });
});

describe('the saved explainer answers', () => {
  const rows = seedCacheStatements().filter((s) => s.params[1] === 'explainer');
  const saved = new Set(rows.map((s) => s.params[0]));

  it.each(highlights)('has one answer per background for "$text" under the key the Worker computes', async (h) => {
    const text = normalizeSelection(h.text)!;
    const row = lessonRowId(h.course as CourseId, SEED_VERSION, h.lesson as never);
    for (const background of Background.options) {
      const key = await sha256Hex(JSON.stringify(['explainer', EXPLAINER_PROMPT_VERSION, row, text, background]));
      expect(saved.has(key), `${h.course}/${h.lesson} ${background}`).toBe(true);
    }
  });

  it('seeds only judge and explainer answers, as upserts', () => {
    const all = seedCacheStatements();
    expect(new Set(all.map((s) => s.params[1]))).toEqual(new Set(['judge', 'explainer']));
    for (const s of all) expect(s.sql).toContain('ON CONFLICT(key) DO UPDATE');
  });
});
