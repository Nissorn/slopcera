import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { CourseId, DraftCourse, LessonSlug, MODEL_STEPS, VerifiedCourse, lessonRowId, summarize } from '~/domain';
import { CatalogQuery, cacheGet, cachePut, courseStatements, listCourses, runStatements, toFtsMatch, toSqlScript } from '~/store';
import { rawCourse } from '../domain/raw-course';

/** A valid course under its own slug, so tests in this file do not see each other's rows. */
function course(slug: string, edit: (c: ReturnType<typeof rawCourse>) => void = () => {}) {
  const raw = rawCourse();
  raw.meta.slug = slug;
  edit(raw);
  return VerifiedCourse.parse(raw);
}

const seedWrite = (c: VerifiedCourse) => courseStatements({ kind: 'seed', course: c, version: 1, publishedAt: 1_700_000_000_000 });
const find = (q: string, tag?: string) => listCourses(env.DB, CatalogQuery.parse({ q, tag }));
const card = async (slug: string) => (await find('')).find((c) => c.slug === slug);
const slugs = async (q: string, tag?: string) => (await find(q, tag)).map((c) => c.slug);

describe('writing a course and listing it', () => {
  it('lists a seeded course with its metadata, sources, lesson count, and derived counts', async () => {
    const c = course('card');
    await runStatements(env.DB, seedWrite(c));
    const listed = await card('card');
    expect(listed).toEqual({
      slug: 'card',
      title: 'Mini',
      summary: 'A tiny course.',
      tags: ['mini'],
      targetBackground: 'cs',
      sources: [{ title: 'Primer', url: null }],
      lessonCount: 2,
      version: 1,
      counts: { supported: 2, unsupported: 1, contradicted: 0, unverifiedEquations: 0, quizDisagreements: 0 },
    });
    expect(listed?.counts).toEqual(summarize(c.verification.lessons));
  });

  it('converges when the same course is written twice', async () => {
    const c = course('twice');
    await runStatements(env.DB, seedWrite(c));
    const first = await card('twice');
    await runStatements(env.DB, seedWrite(c));
    expect(await card('twice')).toEqual(first);
    expect(first).toBeDefined();
    expect((await find('')).filter((x) => x.slug === 'twice')).toHaveLength(1);
  });

  it('counts the right lessons after a rewrite that reorders them and then drops one', async () => {
    const reordered = course('reorder', (r) => {
      r.lessons[1]!.prerequisites = [];
    });
    await runStatements(env.DB, seedWrite(course('reorder')));
    const swapped = VerifiedCourse.parse({
      ...structuredClone(reordered),
      lessons: [reordered.lessons[1], reordered.lessons[0]],
      verification: { ...reordered.verification, lessons: [reordered.verification.lessons[1], reordered.verification.lessons[0]] },
    });
    await runStatements(env.DB, seedWrite(swapped));
    expect((await card('reorder'))?.lessonCount).toBe(2);

    const dropped = VerifiedCourse.parse({
      ...structuredClone(swapped),
      lessons: [swapped.lessons[0]],
      verification: { ...swapped.verification, lessons: [swapped.verification.lessons[0]] },
    });
    await runStatements(env.DB, seedWrite(dropped));
    expect((await card('reorder'))?.lessonCount).toBe(1);
  });

  it('hides a draft from the catalog until it is published', async () => {
    await env.DB.prepare(
      `INSERT INTO user (id, display_name, google_sub, email, created_at) VALUES ('u1', 'Ada', 'g1', 'a@example.com', 0)`,
    ).run();
    const { verification: _v, ...draft } = structuredClone(rawCourse());
    draft.meta.slug = 'drafty';
    const write = () =>
      courseStatements({ kind: 'draft', course: DraftCourse.parse(draft), ownerUserId: 'u1', sourceKind: 'import' });
    await runStatements(env.DB, write());
    await runStatements(env.DB, write());
    expect(await card('drafty')).toBeUndefined();
    const versions = await env.DB.prepare(`SELECT version, report_json FROM course_version WHERE course_id = 'drafty'`).all();
    expect(versions.results, 'second draft write reuses the one draft version').toEqual([{ version: 1, report_json: null }]);
  });

  it('stores each lesson under the key lessonRowId() derives, for a seed and for a draft', async () => {
    const c = course('keyed');
    await runStatements(env.DB, seedWrite(c));
    const seeded = await env.DB.prepare(`SELECT id FROM lesson WHERE course_id = 'keyed' ORDER BY position`).all<{ id: string }>();
    expect(seeded.results.map((r) => r.id)).toEqual(c.lessons.map((l) => lessonRowId(CourseId.parse('keyed'), 1, l.slug)));

    await env.DB.prepare(
      `INSERT INTO user (id, display_name, google_sub, email, created_at) VALUES ('u-keyed', 'Ada', 'g-keyed', 'k@example.com', 0)`,
    ).run();
    const { verification: _v, ...draft } = structuredClone(rawCourse());
    draft.meta.slug = 'keyed-draft';
    await runStatements(
      env.DB,
      courseStatements({ kind: 'draft', course: DraftCourse.parse(draft), ownerUserId: 'u-keyed', sourceKind: 'import' }),
    );
    const drafted = await env.DB.prepare(`SELECT id FROM lesson WHERE course_id = 'keyed-draft' ORDER BY position`).all<{ id: string }>();
    expect(drafted.results.map((r) => r.id)).toEqual(
      draft.lessons.map((l) => lessonRowId(CourseId.parse('keyed-draft'), 1, LessonSlug.parse(l.slug))),
    );
  });

  it('clears the slop check report when a draft is rewritten', async () => {
    await env.DB.prepare(
      `INSERT INTO user (id, display_name, google_sub, email, created_at) VALUES ('u-report', 'Ada', 'g-report', 'r@example.com', 0)`,
    ).run();
    const { verification: _v, ...draft } = structuredClone(rawCourse());
    draft.meta.slug = 'report-draft';
    const write = () =>
      courseStatements({ kind: 'draft', course: DraftCourse.parse(draft), ownerUserId: 'u-report', sourceKind: 'import' });
    await runStatements(env.DB, write());
    await env.DB.prepare(`UPDATE course_version SET report_json = '{"checked":true}' WHERE course_id = 'report-draft'`).run();
    await runStatements(env.DB, write());
    const row = await env.DB.prepare(`SELECT report_json FROM course_version WHERE course_id = 'report-draft'`).all();
    expect(row.results).toEqual([{ report_json: null }]);
  });

  it("changes nothing when a draft write races for a slug another creator owns", async () => {
    await env.DB.prepare(
      `INSERT INTO user (id, display_name, google_sub, email, created_at)
       VALUES ('u-owner', 'Ada', 'g-owner', 'o@example.com', 0), ('u-loser', 'Bob', 'g-loser', 'l@example.com', 0)`,
    ).run();
    const { verification: _v, ...draft } = structuredClone(rawCourse());
    draft.meta.slug = 'raced-slug';
    await runStatements(env.DB, courseStatements({ kind: 'draft', course: DraftCourse.parse(draft), ownerUserId: 'u-owner', sourceKind: 'import' }));

    const rows = async () => {
      const [versions, lessons, quiz, docs, chunks] = await env.DB.batch([
        env.DB.prepare(`SELECT * FROM course_version WHERE course_id = 'raced-slug'`),
        env.DB.prepare(`SELECT * FROM lesson WHERE course_id = 'raced-slug' ORDER BY id`),
        env.DB.prepare(`SELECT q.* FROM quiz_item q JOIN lesson l ON l.id = q.lesson_id WHERE l.course_id = 'raced-slug' ORDER BY q.id`),
        env.DB.prepare(`SELECT id FROM source_doc ORDER BY id`),
        env.DB.prepare(`SELECT id FROM source_chunk ORDER BY id`),
      ]);
      return [versions, lessons, quiz, docs, chunks].map((r) => r!.results);
    };
    const before = await rows();

    const loser = JSON.parse(JSON.stringify(draft).replaceAll('abcdef12', '0badc0de'));
    loser.meta.title = 'Taken over';
    loser.lessons = loser.lessons.slice(1).map((l: { title: string; prerequisites: string[] }) => ({ ...l, title: 'Mine now', prerequisites: [] }));
    await runStatements(env.DB, courseStatements({ kind: 'draft', course: DraftCourse.parse(loser), ownerUserId: 'u-loser', sourceKind: 'import' }));

    expect(await rows()).toEqual(before);
  });

  it('refuses a write that needs more statements than a Worker may run', async () => {
    const stmt = { sql: 'SELECT 1', params: [] };
    await expect(runStatements(env.DB, Array.from({ length: 41 }, () => stmt))).rejects.toThrow();
  });

  it('produces a script that writes the same rows as the batch', async () => {
    const viaBatch = course('via-batch');
    const viaScript = course('via-script');
    await runStatements(env.DB, seedWrite(viaBatch));
    for (const sql of toSqlScript(seedWrite(viaScript)).split(';\n').filter(Boolean)) await env.DB.prepare(sql).run();
    const a = await card('via-batch');
    const b = await card('via-script');
    expect(a).toBeDefined();
    expect({ ...b, slug: 'via-batch' }).toEqual(a);
  });

  it("escapes quotes in text so an apostrophe survives the script", async () => {
    const c = course('quote', (r) => (r.meta.title = "Newton's laws"));
    for (const sql of toSqlScript(seedWrite(c)).split(';\n').filter(Boolean)) await env.DB.prepare(sql).run();
    expect((await card('quote'))?.title).toBe("Newton's laws");
  });
});

describe('catalog search', () => {
  it('finds a course by title word, prefix, tag, and source title, ignoring case and spacing', async () => {
    await runStatements(env.DB, seedWrite(course('findme', (r) => {
      r.meta.title = 'Quantum Walks';
      r.meta.tags = ['qc', 'graph-theory'];
      r.sources[0]!.title = 'Venegas-Andraca survey';
    })));
    for (const q of ['quantum', 'QUANT', '  quantum   walks ', 'graph', 'venegas', 'andraca survey']) {
      expect(await slugs(q), q).toContain('findme');
    }
  });

  it('returns nothing for a term no course has', async () => {
    expect(await slugs('xyzzyplugh')).toEqual([]);
  });

  it('returns every course for an empty query', async () => {
    expect((await slugs('')).length).toBeGreaterThan(0);
  });

  it('treats FTS syntax in user input as plain text', async () => {
    for (const q of ['"', 'title:x', 'NEAR(a b)', '*', 'a OR', ')(', 'a-b', "it's"]) {
      await expect(find(q), q).resolves.toBeDefined();
    }
  });

  it('follows a retitle: the old word stops matching and the new one starts', async () => {
    await runStatements(env.DB, seedWrite(course('retitle', (r) => (r.meta.title = 'Aardvark basics'))));
    expect(await slugs('aardvark')).toContain('retitle');
    await runStatements(env.DB, seedWrite(course('retitle', (r) => (r.meta.title = 'Zebra basics'))));
    expect(await slugs('aardvark')).not.toContain('retitle');
    expect(await slugs('zebra')).toContain('retitle');
  });

  it('filters by exact tag', async () => {
    await runStatements(env.DB, seedWrite(course('tagged', (r) => (r.meta.tags = ['only-here']))));
    expect(await slugs('', 'only-here')).toEqual(['tagged']);
    expect(await slugs('', 'only')).toEqual([]);
  });

  it('turns text into a quoted prefix query', () => {
    expect(toFtsMatch('Raissi  PINN')).toBe('"raissi"* AND "pinn"*');
    expect(toFtsMatch('a-b')).toBe('"a"* AND "b"*');
    expect(toFtsMatch('"*()')).toBeNull();
  });
});

describe('source chunks', () => {
  it('are full-text searchable once written', async () => {
    await runStatements(env.DB, seedWrite(course('chunky')));
    const hit = await env.DB.prepare(
      `SELECT c.id FROM chunk_fts JOIN source_chunk c ON c.rid = chunk_fts.rowid WHERE chunk_fts MATCH 'gradient' AND c.doc_id = 'abcdef12'`,
    ).first<{ id: string }>();
    expect(hit?.id).toBe('abcdef12-p1-c0');
  });

  it('are searchable by the new text after a rewrite changes them', async () => {
    const edited = course('chunky', (r) => (r.sources[0]!.chunks[0]!.md = 'Momentum accumulates velocity.'));
    await runStatements(env.DB, seedWrite(edited));
    const find = (term: string) =>
      env.DB.prepare(`SELECT c.id FROM chunk_fts JOIN source_chunk c ON c.rid = chunk_fts.rowid WHERE chunk_fts MATCH ?1 AND c.doc_id = 'abcdef12'`).bind(term).all();
    expect((await find('momentum')).results).toHaveLength(1);
    expect((await find('negative')).results).toEqual([]);
  });
});

describe('AI cache', () => {
  it('stores a response for every model step and serves it back, counting hits', async () => {
    for (const kind of MODEL_STEPS) {
      await cachePut(env.DB, { key: `k-${kind}`, kind, lessonId: null, responseJson: `{"s":"${kind}"}`, model: 'p/m' });
      expect(await cacheGet(env.DB, `k-${kind}`), kind).toEqual({ responseJson: `{"s":"${kind}"}`, model: 'p/m' });
    }
    const hits = await env.DB.prepare(`SELECT hits FROM ai_cache WHERE key = 'k-lesson'`).first<{ hits: number }>();
    expect(hits?.hits).toBe(1);
  });

  it('returns null on a miss and keeps the first of two writes for one key', async () => {
    expect(await cacheGet(env.DB, 'absent')).toBeNull();
    const entry = { key: 'dup', kind: 'judge' as const, lessonId: null, model: 'p/m' };
    await cachePut(env.DB, { ...entry, responseJson: '1' });
    await cachePut(env.DB, { ...entry, responseJson: '2' });
    expect((await cacheGet(env.DB, 'dup'))?.responseJson).toBe('1');
  });

  it('rejects a step the registry does not know', async () => {
    await expect(cachePut(env.DB, { key: 'bad', kind: 'nope' as never, lessonId: null, responseJson: '{}', model: 'p/m' })).rejects.toThrow();
  });
});
