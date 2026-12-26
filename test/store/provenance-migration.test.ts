import { type D1Migration, applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { storedSourceBySha } from '~/store';

// A second database, so rows can be written before migration 0005 runs over them.
const { PRE_0005: db, TEST_MIGRATIONS } = env as unknown as { PRE_0005: D1Database; TEST_MIGRATIONS: D1Migration[] };

const sha = (id: string) => id.padEnd(64, '0');
const user = (id: string) => db.prepare(`INSERT INTO user (id, display_name, google_sub, email, created_at) VALUES (?1, ?1, ?1, 'a@example.com', 1)`).bind(id);
const doc = (id: string) =>
  db.prepare(`INSERT INTO source_doc (id, title, sha256, page_count, license, ingest) VALUES (?1, ?1, ?2, 2, 'CC0-1.0', 'plain-text')`).bind(id, sha(id));
const course = (id: string, owner: string | null, createdAt: number, kind = 'pdf') =>
  db
    .prepare(
      `INSERT INTO course (id, slug, owner_user_id, title, summary, target_background, status, source_kind, created_at, updated_at)
       VALUES (?1, ?1, ?2, ?1, ?1, 'cs', 'draft', ?3, ?4, ?4)`,
    )
    .bind(id, owner, kind, createdAt);
const version = (courseId: string, docIds: string[] | null) =>
  db.prepare(`INSERT INTO course_version (course_id, version, doc_ids_json) VALUES (?1, 1, ?2)`).bind(courseId, docIds && JSON.stringify(docIds));
const courseSource = (courseId: string, docId: string) => db.prepare(`INSERT INTO course_source (course_id, doc_id, position) VALUES (?1, ?2, 0)`).bind(courseId, docId);

beforeAll(async () => {
  const at = TEST_MIGRATIONS.findIndex((m) => m.name.startsWith('0005'));
  await applyD1Migrations(db, TEST_MIGRATIONS.slice(0, at));
  await db.batch([
    user('first'),
    user('later'),
    ...['d0000001', 'd0000002', 'd0000003', 'd0000004', 'd0000005'].map(doc),
    // The later course is written first, so row order cannot pass for age.
    course('later-course', 'later', 200),
    version('later-course', ['d0000001']),
    course('first-course', 'first', 100),
    version('first-course', ['d0000001']),
    // A published course from before drafts kept their own doc list.
    course('old-course', 'first', 50),
    version('old-course', null),
    courseSource('old-course', 'd0000002'),
    course('seed-course', null, 10, 'seed'),
    version('seed-course', null),
    courseSource('seed-course', 'd0000003'),
    course('orphan-course', null, 20),
    version('orphan-course', ['d0000004']),
    course('copy-of-orphan', 'later', 300),
    version('copy-of-orphan', ['d0000004']),
  ]);
  await applyD1Migrations(db, TEST_MIGRATIONS);
});

const seenBy = async (id: string, who: string) => (await storedSourceBySha(db, sha(id), who)).kind;

describe('migration 0005 on docs stored before it', () => {
  it('gives a draft\'s doc to the creator of the earliest course that uses it', async () => {
    expect([await seenBy('d0000001', 'first'), await seenBy('d0000001', 'later')]).toEqual(['own', 'creator']);
  });

  it('gives a published doc with no draft list to that course\'s creator', async () => {
    expect([await seenBy('d0000002', 'first'), await seenBy('d0000002', 'later')]).toEqual(['own', 'creator']);
  });

  it('marks a seeded doc as read by Slopsera, with no supplier', async () => {
    expect(await seenBy('d0000003', 'first')).toBe('slopsera');
  });

  it('gives a doc to nobody when its earliest user deleted their account, or when no course uses it', async () => {
    expect([await seenBy('d0000004', 'later'), await seenBy('d0000005', 'first')]).toEqual(['creator', 'creator']);
  });
});
