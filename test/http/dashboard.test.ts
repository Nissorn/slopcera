import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGoogle } from '../fakes/google';
import { app, signIn } from '../support';
import { backdatePace, enrollForm, lessonUrl, lessons, quizItem, report, slug } from './learner';
import { attr, page, scan } from './page';

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
});
afterEach(() => vi.unstubAllGlobals());

const decode = (s: string) => s.replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const textOf = async (html: string, selector: string) => decode((await scan(html, selector))[0]?.text ?? '');
const dashboard = (cookie: string) => page('/learning', { headers: { cookie } });
const row = (selector: string) => `[data-course-slug="${slug}"] ${selector}`;

describe('the My learning dashboard', () => {
  it('sends a signed-out visitor to sign in and back here', async () => {
    const res = await app('/learning');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/signin?next=%2Flearning');
  });

  it('greets a new learner by first name and points at the catalog, with no resume button', async () => {
    const sid = await signIn(google.person({ name: 'Ada Lovelace' }));
    const { status, html } = await dashboard(sid);
    expect(status).toBe(200);
    expect((await scan(html, 'h1'))[0]?.text).toBe('Good to see you, Ada');
    expect((await scan(html, '.status-line'))[0]?.text).toBe('Enroll in a course to start tracking your pace.');
    expect(await scan(html, '.resume-main')).toEqual([]);
    expect(await attr(html, '.empty a', 'href')).toEqual(['/']);
  });

  it('lists an enrolled course with lessons done, quiz accuracy, pace status, and a resume link to the last read block', async () => {
    const sid = await signIn(google.person({ name: 'Ada Lovelace' }));
    await enrollForm(sid);
    await report(sid, 0, { kind: 'complete' });
    await report(sid, 1, { kind: 'read', block: 'tradeoff' });
    await report(sid, 1, { kind: 'attempt', attemptId: crypto.randomUUID(), item: quizItem(1).id, chosen: quizItem(1).correct });
    await report(sid, 1, { kind: 'attempt', attemptId: crypto.randomUUID(), item: quizItem(1).id, chosen: quizItem(1).correct === 'A' ? 'B' : 'A' });
    const { html } = await dashboard(sid);

    expect(await textOf(html, row('h3'))).toBe('Gradient descent in three lessons');
    expect((await scan(html, row('.ring')))[0]?.text).toBe('33%');
    expect((await scan(html, row('.where')))[0]?.text).toBe(`Lesson 2 of ${lessons.length} · ${lessons[1]!.title}`);
    expect((await scan(html, row('.pace-badge')))[0]?.text).toBe('On track');
    const facts = (await scan(html, row('.facts')))[0]!.text;
    expect(facts).toContain('3 lessons / week');
    expect(facts).toContain('Finish by ');
    expect(facts).toContain('Quiz 50%');
    expect(await attr(html, row('a.resume'), 'href')).toEqual([lessonUrl(1, 'tradeoff')]);
    expect((await scan(html, '.resume-main'))[0]?.text).toBe('Resume Lesson 2 →');
    expect(await attr(html, '.resume-main', 'href')).toEqual([lessonUrl(1, 'tradeoff')]);
    expect((await scan(html, '[data-tile="lessons"] .num'))[0]?.text).toBe(`1 / ${lessons.length}`);
    expect((await scan(html, '[data-tile="quiz"] .num'))[0]?.text).toBe('50%');
    expect(await textOf(html, '.status-line')).toBe(`You're on track in 1 of 1 course. Pick up at Lesson 2 of ${(await textOf(html, row('h3')))}.`);
  });

  it('shows Behind when the pace expects more than was done', async () => {
    const person = google.person();
    const sid = await signIn(person);
    await enrollForm(sid);
    await backdatePace(person.sub, 21);
    const { html } = await dashboard(sid);
    const [badge] = await scan(html, row('.pace-badge'), ['data-status']);
    expect(badge?.text).toBe('Behind');
    expect(badge?.attrs['data-status']).toBe('behind');
    expect(await textOf(html, '.status-line')).toMatch(/^You're on track in 0 of 1 course\./);
  });

  it('changes the pace from the course row and comes back to the dashboard', async () => {
    const sid = await signIn(google.person());
    await enrollForm(sid);
    const { html } = await dashboard(sid);
    expect(await attr(html, row('form.enroll'), 'action')).toEqual(['/learning/enroll']);
    expect(await attr(html, row('input[name=next]'), 'value')).toEqual(['/learning']);
    await enrollForm(sid, { lessons: '5', next: '/learning' });
    expect((await scan((await dashboard(sid)).html, row('.facts')))[0]!.text).toContain('5 lessons / week');
  });

  it('says every course is finished, with no main resume button and a Review link, once every lesson is complete', async () => {
    const sid = await signIn(google.person());
    await enrollForm(sid);
    for (let i = 0; i < lessons.length; i++) await report(sid, i, { kind: 'complete' });
    const { html } = await dashboard(sid);
    expect(await textOf(html, '.status-line')).toBe("You've finished every course you enrolled in.");
    expect(await scan(html, '.resume-main')).toEqual([]);
    expect((await scan(html, row('a.resume')))[0]?.text).toBe('Review');
    expect((await scan(html, row('.pace-badge')))[0]?.text).toBe('Finished');
  });

  it('escapes the learner\'s Google name in text and in attributes', async () => {
    const name = '<img src=x onerror=alert(1)> "quoted" Mallory';
    const sid = await signIn(google.person({ name }));
    const { html } = await dashboard(sid);
    expect(await scan(html, 'img'), 'no element was injected').toEqual([]);
    expect(await textOf(html, 'h1')).toBe('Good to see you, <img');
    const [avatar] = await scan(html, '.avatar', ['aria-label']);
    expect(decode(avatar!.attrs['aria-label']!)).toBe(`Account: ${name}`);
  });

  it('shows the learner\'s initial in the nav and Sign in to a visitor', async () => {
    const sid = await signIn(google.person({ name: 'grace hopper' }));
    expect((await scan((await dashboard(sid)).html, '.nav .avatar', ['href']))[0]).toMatchObject({ text: 'G', attrs: { href: '/account' } });
    const visitor = await page('/');
    expect(await attr(visitor.html, '.nav .signin', 'href')).toEqual(['/signin?next=%2F']);
    expect(await scan(visitor.html, '.nav .avatar')).toEqual([]);
  });
});
