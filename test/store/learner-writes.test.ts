import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { CourseSlug, LessonRef, type Pace, UserId, millis } from '~/domain';
import { addPersonalItem, attemptFeedback, enroll, ensureEnrolled, learnerCourses, personalItems, recordProgress, upsertGoogleUser } from '~/store';
import { lessonId, quizItem, slug as seedSlug } from '../http/learner';

const NOW = millis(1_800_000_000_000);
const SEED = CourseSlug.parse(seedSlug);

async function learner(): Promise<UserId> {
  return (await upsertGoogleUser(env.DB, { sub: `lw-${crypto.randomUUID()}`, email: 'lw@example.com', name: 'Writer' }, millis(1))).id;
}

const paceOf = async (user: UserId) =>
  JSON.parse((await env.DB.prepare(`SELECT pace_json FROM enrollment WHERE user_id = ?1`).bind(user).first<{ pace_json: string }>())!.pace_json) as Pace;

const attempt = (chosen: 'A' | 'B' | 'C' | 'D', attemptId = crypto.randomUUID()) => ({
  attemptId,
  write: { lesson: lessonId(0), event: { kind: 'attempt' as const, attemptId, item: quizItem(0).id, chosen } },
});

describe('ensureEnrolled', () => {
  it('enrolls a new learner at 3 lessons a week', async () => {
    const user = await learner();
    expect(await ensureEnrolled(env.DB, user, SEED, NOW)).toBe('now');
    expect(await paceOf(user)).toEqual({ kind: 'per-week', lessons: 3, setAt: NOW });
  });

  it('keeps the pace the learner already chose', async () => {
    const user = await learner();
    await enroll(env.DB, user, SEED, { kind: 'per-week', lessons: 5, setAt: millis(5) }, millis(5));
    expect(await ensureEnrolled(env.DB, user, SEED, NOW)).toBe('already');
    expect(await paceOf(user)).toEqual({ kind: 'per-week', lessons: 5, setAt: 5 });
  });

  it('refuses a course that is not published and enrolls in nothing', async () => {
    const user = await learner();
    expect(await ensureEnrolled(env.DB, user, CourseSlug.parse('no-such-course'), NOW)).toBe('no_such_course');
    const rows = await env.DB.prepare(`SELECT count(*) AS n FROM enrollment WHERE user_id = ?1`).bind(user).first<{ n: number }>();
    expect(rows?.n).toBe(0);
  });
});

describe('attemptFeedback', () => {
  it('names the misconception behind a wrong answer', async () => {
    const user = await learner();
    await ensureEnrolled(env.DB, user, SEED, NOW);
    const { attemptId, write } = attempt('B');
    expect(await recordProgress(env.DB, user, write, NOW, 'mcp')).toBe('ok');
    expect(await attemptFeedback(env.DB, user, attemptId)).toEqual({
      correct: false,
      chosen: 'B',
      answer: 'A',
      explanation: 'The update subtracts a multiple of the gradient, so the point moves where $f$ decreases fastest.',
      likelyMisconception: 'That would climb the function. The rule subtracts $\\eta \\nabla f(x_k)$.',
    });
  });

  it('has no misconception to show for a right answer', async () => {
    const user = await learner();
    await ensureEnrolled(env.DB, user, SEED, NOW);
    const { attemptId, write } = attempt('A');
    await recordProgress(env.DB, user, write, NOW, 'mcp');
    expect(await attemptFeedback(env.DB, user, attemptId)).toMatchObject({ correct: true, chosen: 'A', answer: 'A', likelyMisconception: null });
  });

  it('returns the first answer when the same attempt id is sent again with another choice', async () => {
    const user = await learner();
    await ensureEnrolled(env.DB, user, SEED, NOW);
    const first = attempt('B');
    await recordProgress(env.DB, user, first.write, NOW, 'mcp');
    const replay = attempt('A', first.attemptId);
    await recordProgress(env.DB, user, replay.write, NOW, 'mcp');
    expect(await attemptFeedback(env.DB, user, first.attemptId)).toMatchObject({ correct: false, chosen: 'B' });
  });

  it('knows nothing of an unknown attempt or another learner\u2019s attempt', async () => {
    const user = await learner();
    const other = await learner();
    await ensureEnrolled(env.DB, user, SEED, NOW);
    const { attemptId, write } = attempt('B');
    await recordProgress(env.DB, user, write, NOW, 'mcp');
    expect(await attemptFeedback(env.DB, user, crypto.randomUUID())).toBeNull();
    expect(await attemptFeedback(env.DB, other, attemptId)).toBeNull();
  });
});

describe('quiz attempts from an agent', () => {
  it('count in the dashboard totals next to the ones made on the web', async () => {
    const user = await learner();
    await ensureEnrolled(env.DB, user, SEED, NOW);
    await recordProgress(env.DB, user, attempt('A').write, NOW, 'web');
    await recordProgress(env.DB, user, attempt('A').write, NOW, 'mcp');
    await recordProgress(env.DB, user, attempt('C').write, NOW, 'mcp');
    const [course] = await learnerCourses(env.DB, user, NOW, SEED);
    expect(course!.quiz).toEqual({ attempts: 3, correct: 2 });
    const sources = await env.DB.prepare(`SELECT source, count(*) AS n FROM quiz_attempt WHERE user_id = ?1 GROUP BY source ORDER BY source`).bind(user).all();
    expect(sources.results).toEqual([
      { source: 'mcp', n: 2 },
      { source: 'web', n: 1 },
    ]);
  });
});

describe('personal items from an agent', () => {
  it('keeps the agent as the source and the agent_addition kind, and shows them to the learner', async () => {
    const user = await learner();
    const lesson = LessonRef.parse(lessonId(0));
    const added = await addPersonalItem(env.DB, user, { kind: 'agent_addition', lesson, block: 'rule' as never, md: 'Try step size 0.1.' }, NOW, 'mcp');
    expect(added).toMatchObject({ kind: 'ok', item: { kind: 'agent_addition', source: 'mcp', md: 'Try step size 0.1.' } });
    await addPersonalItem(env.DB, user, { kind: 'note', lesson, block: 'rule' as never, md: 'Mine.' }, NOW + 1, 'web');
    expect((await personalItems(env.DB, user, lesson)).map((i) => [i.kind, i.source])).toEqual([
      ['agent_addition', 'mcp'],
      ['note', 'web'],
    ]);
  });

  it('is not found when the block is not in the lesson', async () => {
    const user = await learner();
    const lesson = LessonRef.parse(lessonId(0));
    expect(await addPersonalItem(env.DB, user, { kind: 'agent_addition', lesson, block: 'nope' as never, md: 'x' }, NOW, 'mcp')).toEqual({ kind: 'not-found' });
  });
});
