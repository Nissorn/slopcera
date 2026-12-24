import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentUser } from '~/auth';
import { type CompileInput, type CompileStep, type LessonSlug } from '~/domain';
import { appEnv } from '~/env';
import { attachCompileCourse, failCompileJob, finishCompileJob, pauseCompileJob, setCompileStep, startCompileJob } from '~/store';
import { fakeGoogle } from '../fakes/google';
import { app, form, signIn } from '../support';
import { draftCourse, importCourse } from './creator';
import { attr, page, scan } from './page';

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
});
afterEach(() => vi.unstubAllGlobals());

const limits = () => appEnv(env).registry.limits;

const input: CompileInput = {
  background: 'cs',
  prerequisitesNote: null,
  sources: [{ sha256: 'a'.repeat(64), title: 'Paper', url: null, license: 'CC-BY-4.0', pageCount: 12 }],
};

async function creator(): Promise<{ sid: string; id: string }> {
  const sid = await signIn(google.person());
  const user = await currentUser(env.DB, new Request('http://example.com/', { headers: { cookie: sid } }));
  return { sid, id: user!.id };
}

async function courseJob(owner: string, step: CompileStep, finish?: (id: string) => Promise<void>): Promise<string> {
  const id = crypto.randomUUID();
  await startCompileJob(env.DB, { id, owner, kind: 'course', input, cap: 99, now: Date.now() });
  await setCompileStep(env.DB, id, step, Date.now());
  await finish?.(id);
  return id;
}

const jobPage = (sid: string | null, id: string) => page(`/create/compiles/${id}`, sid ? { headers: { cookie: sid } } : undefined);

async function phases(html: string): Promise<[state: string | null, name: string, detail: string][]> {
  const [items, names, details] = await Promise.all([
    scan(html, 'li[data-phase]', ['data-state']),
    scan(html, 'li[data-phase] .name'),
    scan(html, 'li[data-phase] .detail'),
  ]);
  return items.map((li, i) => [li.attrs['data-state'] ?? null, names[i]!.text, details[i]!.text]);
}

const decoded = (text: string | undefined) => text?.replaceAll('&#39;', "'");

describe('the upload page', () => {
  it('warns about free-tier providers before the file input and shows the compiles left today', async () => {
    const { sid } = await creator();
    const { status, html } = await page('/create/new', { headers: { cookie: sid } });
    expect(status).toBe(200);
    const [warning] = await scan(html, '[data-upload-warning]');
    expect(warning?.text).toContain('may use uploaded content to improve their products');
    expect(warning?.text).toContain('Do not upload private or confidential PDFs');
    expect(html.indexOf('data-upload-warning')).toBeLessThan(html.indexOf('type="file"'));
    const [quota] = await scan(html, '[data-quota]');
    expect(quota?.text).toBe(`${limits().compilesPerCreatorPerDay} compiles left today`);
    expect(await attr(html, 'option', 'value')).toEqual(['cs', 'physics', 'finance', 'biology', 'high-school']);
    expect(await attr(html, 'textarea[name="prerequisitesNote"]', 'maxlength')).toEqual(['600']);
  });

  it('counts a started compile against the day and disables the start button at the cap', async () => {
    const { sid, id } = await creator();
    const cap = limits().compilesPerCreatorPerDay;
    await courseJob(id, { phase: 'outline' });
    const [quota] = await scan((await page('/create/new', { headers: { cookie: sid } })).html, '[data-quota]');
    expect(quota?.text).toBe(`${cap - 1} ${cap - 1 === 1 ? 'compile' : 'compiles'} left today`);

    for (let i = 1; i < cap; i++) await courseJob(id, { phase: 'outline' });
    const { html } = await page('/create/new', { headers: { cookie: sid } });
    expect((await scan(html, '[data-quota]'))[0]?.text).toBe('0 compiles left today');
    expect(await attr(html, '[data-start]', 'disabled')).toEqual(['']);
    expect((await scan(html, '[data-reason]'))[0]?.text).toContain(`You have used all ${cap} compiles for today`);
  });

  it('sends a visitor who is not signed in to sign in, and returns here afterwards', async () => {
    const res = await app('/create/new');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toContain(encodeURIComponent('/create/new'));
  });

  it('is linked from the creator studio', async () => {
    const { sid } = await creator();
    const { html } = await page('/create/', { headers: { cookie: sid } });
    expect(await attr(html, 'a[href="/create/new"]', 'href')).toEqual(['/create/new']);
  });
});

describe('the job page', () => {
  it('shows the phase and the item in work for a running job, and reads as a set of steps', async () => {
    const { sid, id: owner } = await creator();
    const id = await courseJob(owner, { phase: 'lessons', done: 2, total: 8 });
    const { status, html } = await jobPage(sid, id);
    expect(status).toBe(200);
    expect(await attr(html, 'main.job', 'data-status')).toEqual(['running']);
    expect(await scan(html, '[data-headline]')).toMatchObject([{ text: 'Compiling your course' }]);
    expect(await phases(html)).toEqual([
      ['done', 'Read PDF', ''],
      ['done', 'Outline', ''],
      ['current', 'Lessons', 'Lesson 3 of 8'],
      ['todo', 'Quizzes', ''],
      ['todo', 'Slop check', ''],
    ]);
    expect(await attr(html, '[role="progressbar"]', 'aria-valuenow')).toEqual(['45']);
    expect(await attr(html, '[data-review]', 'hidden')).toEqual(['']);
    expect(await scan(html, '[data-note]', ['hidden'])).toMatchObject([{ attrs: { hidden: '' } }]);
  });

  it('shows the PDF being read, with no outline yet', async () => {
    const { sid, id: owner } = await creator();
    const { html } = await jobPage(sid, await courseJob(owner, { phase: 'read', done: 0, total: 2 }));
    expect((await phases(html)).map(([state, , detail]) => [state, detail])).toEqual([['current', 'PDF 1 of 2'], ['todo', ''], ['todo', ''], ['todo', ''], ['todo', '']]);
    expect(await attr(html, '[role="progressbar"]', 'aria-valuenow')).toEqual(['0']);
  });

  it('says a paused job waits for the rate limit and resumes on its own', async () => {
    const { sid, id: owner } = await creator();
    const id = await courseJob(owner, { phase: 'quizzes', done: 4, total: 8 }, (id) => pauseCompileJob(env.DB, id, Date.now()));
    const { html } = await jobPage(sid, id);
    expect(await attr(html, 'main.job', 'data-status')).toEqual(['paused']);
    expect(decoded((await scan(html, '[data-note]'))[0]?.text)).toBe("Paused: waiting for the model's rate limit to reset. It resumes on its own.");
    expect((await phases(html)).filter(([state]) => state === 'current')).toEqual([['current', 'Quizzes', 'Quiz 5 of 8']]);
  });

  it('shows why a failed job failed and links back to the upload page', async () => {
    const { sid, id: owner } = await creator();
    const id = await courseJob(owner, { phase: 'outline' }, (id) => failCompileJob(env.DB, id, 'The outline did not name any lesson.', Date.now()));
    const { html } = await jobPage(sid, id);
    expect(await attr(html, 'main.job', 'data-status')).toEqual(['failed']);
    expect((await scan(html, '[data-headline]'))[0]?.text).toBe('The compile failed');
    expect((await scan(html, '[data-note]'))[0]?.text).toBe('The outline did not name any lesson.');
    expect(await scan(html, '[data-retry]', ['href', 'hidden'])).toMatchObject([{ attrs: { href: '/create/new', hidden: null } }]);
  });

  it('links a ready job to the review page of its draft', async () => {
    const { sid, id: owner } = await creator();
    expect((await importCourse(sid, draftCourse('ready-draft'))).status).toBe(201);
    const id = await courseJob(owner, { phase: 'check', done: 2, total: 2 }, async (id) => {
      await attachCompileCourse(env.DB, id, 'ready-draft', Date.now());
      await finishCompileJob(env.DB, id, Date.now());
    });
    const { html } = await jobPage(sid, id);
    expect(await attr(html, 'main.job', 'data-status')).toEqual(['ready']);
    expect(await scan(html, '[data-review]', ['href', 'hidden'])).toMatchObject([{ attrs: { href: '/create/ready-draft/', hidden: null }, text: 'Open the review page' }]);
    expect((await phases(html)).map(([state]) => state)).toEqual(['done', 'done', 'done', 'done', 'done']);
    expect(await attr(html, '[role="progressbar"]', 'aria-valuenow')).toEqual(['100']);
  });

  it('names the lesson of a recompile and returns to that lesson', async () => {
    const { sid, id: owner } = await creator();
    expect((await importCourse(sid, draftCourse('lesson-job'))).status).toBe(201);
    const id = crypto.randomUUID();
    await startCompileJob(env.DB, { id, owner, kind: 'lesson', courseId: 'lesson-job', lessonSlug: 'one' as LessonSlug, cap: 99, now: Date.now() });
    const running = await jobPage(sid, id);
    expect((await scan(running.html, '[data-headline]'))[0]?.text).toBe('Recompiling the lesson');
    expect((await scan(running.html, '.job-subject'))[0]?.text).toContain('Lesson one of Course lesson-job');
    expect(await phases(running.html)).toEqual([
      ['current', 'Lesson text', 'Lesson 1 of 1'],
      ['todo', 'Quizzes', ''],
      ['todo', 'Slop check', ''],
    ]);

    await finishCompileJob(env.DB, id, Date.now());
    const ready = await jobPage(sid, id);
    expect(await attr(ready.html, '[data-review]', 'href')).toEqual(['/create/lesson-job/one/']);
  });

  it('answers 404 for another creator, for a missing job, and sends a visitor to sign in', async () => {
    const owner = await creator();
    const other = await creator();
    const id = await courseJob(owner.id, { phase: 'outline' });
    expect((await jobPage(other.sid, id)).status).toBe(404);
    expect((await jobPage(owner.sid, crypto.randomUUID())).status).toBe(404);
    expect((await jobPage(null, id)).status).toBe(303);
    expect((await jobPage(owner.sid, id)).status).toBe(200);
  });
});

describe('recompiling one lesson', () => {
  async function lessonPage(sid: string, slug: string) {
    return page(`/create/${slug}/one/`, { headers: { cookie: sid } });
  }

  it('shows a secondary Recompile lesson button with the recompiles left and what it replaces', async () => {
    const { sid } = await creator();
    expect((await importCourse(sid, draftCourse('rc-button'))).status).toBe(201);
    const { html } = await lessonPage(sid, 'rc-button');
    expect(await scan(html, 'form.recompile-form', ['action', 'method'])).toMatchObject([{ attrs: { action: '/create/rc-button/one/recompile', method: 'post' } }]);
    const [button] = await scan(html, 'form.recompile-form button', ['class', 'disabled']);
    expect(button).toMatchObject({ text: 'Recompile lesson', attrs: { class: 'btn', disabled: null } });
    const cap = limits().recompilesPerCreatorPerDay;
    expect((await scan(html, '[data-recompiles]'))[0]?.text).toBe(`${cap} of ${cap} lesson recompiles left today`);
    expect((await scan(html, '.recompile'))[0]?.text).toContain("replaces this lesson's text and quiz");
    expect((await scan(html, '.recompile'))[0]?.text).toContain('runs its slop check again');
  });

  it('disables the button once the day is used up, and the route refuses too', async () => {
    const { sid, id: owner } = await creator();
    expect((await importCourse(sid, draftCourse('rc-capped'))).status).toBe(201);
    const cap = limits().recompilesPerCreatorPerDay;
    for (let i = 0; i < cap; i++) {
      await startCompileJob(env.DB, { id: crypto.randomUUID(), owner, kind: 'lesson', courseId: 'rc-capped', lessonSlug: 'one' as LessonSlug, cap, now: Date.now() });
    }
    const { html } = await lessonPage(sid, 'rc-capped');
    expect(await attr(html, 'form.recompile-form button', 'disabled')).toEqual(['']);
    expect((await scan(html, '[data-recompiles]'))[0]?.text).toContain(`You have used all ${cap} lesson recompiles for today`);
    expect((await form('/create/rc-capped/one/recompile', sid, {})).status).toBe(429);
  });

  it('is not offered on a lesson that is not found', async () => {
    const { sid } = await creator();
    const { status, html } = await page('/create/nothing-here/one/', { headers: { cookie: sid } });
    expect(status).toBe(404);
    expect(await scan(html, 'form.recompile-form')).toHaveLength(0);
  });
});
