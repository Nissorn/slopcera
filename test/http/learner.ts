import { env } from 'cloudflare:workers';
import { lessonRowId } from '~/domain';
import { type CourseView, type LearnerSnapshot, href } from '~/reader';
import { SEED_VERSION, seedCourses } from '../../seed';
import { app, form, json } from '../support';

export const course = seedCourses()[0]!;
export const slug = course.meta.slug;
export const lessons = course.lessons;
export const lessonUrl = (n: number, block?: string) => href(slug, lessons[n]!.slug, block as never);
export const lessonId = (n: number) => lessonRowId(course.meta.slug as never, SEED_VERSION, lessons[n]!.slug);
export const quizItem = (lesson: number, n = 0) => lessons[lesson]!.quiz[n]!;

export const DAY = 86_400_000;

export async function snapshot(cookie: string | null, courseSlug: string = slug): Promise<LearnerSnapshot> {
  const res = await app(`/api/learner/courses/${courseSlug}`, cookie ? { headers: { cookie } } : undefined);
  return res.json();
}

/** The enrolled course as the learner sees it. Fails the test when the learner is signed out or not enrolled. */
export async function enrolledCourse(cookie: string | null, courseSlug: string = slug): Promise<CourseView> {
  const snap = await snapshot(cookie, courseSlug);
  if (!snap.signedIn || !snap.course) throw new Error('expected a signed-in learner who is enrolled');
  return snap.course;
}

export const enrollForm = (cookie: string | null, fields: Record<string, string> = {}) =>
  form('/learning/enroll', cookie, { course: slug, pace: 'per-week', lessons: '3', next: href(slug), ...fields });

export const report = (cookie: string | null, lesson: number, event: object) => json('/api/progress', cookie, { lesson: lessonId(lesson), event });

export const userIdOf = async (sub: string) =>
  (await env.DB.prepare(`SELECT id FROM user WHERE google_sub = ?1`).bind(sub).first<{ id: string }>())!.id;

/** Rewrites when the learner's current pace took effect, to arrange time-dependent state without a fake clock. */
export async function backdatePace(sub: string, daysAgo: number): Promise<void> {
  await env.DB.prepare(`UPDATE enrollment SET pace_json = json_set(pace_json, '$.setAt', ?2) WHERE user_id = ?1`)
    .bind(await userIdOf(sub), Date.now() - daysAgo * DAY)
    .run();
}

export async function backdateCompletions(sub: string, daysAgo: number): Promise<void> {
  await env.DB.prepare(`UPDATE progress SET completed_at = ?2 WHERE user_id = ?1 AND status = 'complete'`)
    .bind(await userIdOf(sub), Date.now() - daysAgo * DAY)
    .run();
}
