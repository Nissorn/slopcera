import { hashToken, randomToken, SESSION_MS } from '~/auth/session';
import { qualifiedClaimId } from '~/domain';
import { type Stmt, courseStatements } from '~/store';
import { stmt } from '~/store/statements';
import type { PlantedDraft } from '../../seed/demo/planted';

export const DEMO_USER = { id: 'demo-presenter', name: 'Demo presenter', sub: 'demo-presenter-local', email: 'demo@slopsera.invalid' } as const;

/** Deletes the course and, through ON DELETE CASCADE, its versions, lessons, checks, and acceptances, then writes the planted draft again. */
export function plantedDraftStatements({ draft, accepted }: PlantedDraft, ownerUserId: string): Stmt[] {
  const slug = draft.meta.slug;
  const lesson = draft.lessons[0]!.slug;
  const rows = accepted.map((a) => ({ claimId: qualifiedClaimId(lesson, a.claimId), text: a.text, reason: a.reason }));
  return [
    stmt(`DELETE FROM course WHERE id = ?1 AND source_kind <> 'seed'`, slug),
    ...courseStatements({ kind: 'draft', course: draft, ownerUserId, sourceKind: 'import' }),
    ...(rows.length === 0
      ? []
      : [
          stmt(
            `INSERT INTO accepted_claim (course_id, version, claim_id, reason, accepted_at, claim_text)
             SELECT ?1, (SELECT version FROM course_version WHERE course_id = ?1 AND published_at IS NULL),
                    json_extract(value, '$.claimId'), json_extract(value, '$.reason'), ?3, json_extract(value, '$.text')
               FROM json_each(?2)`,
            slug, JSON.stringify(rows), Date.now(),
          ),
        ]),
  ];
}

/** A demo user with one new session. Earlier sessions of that user end, so one cookie works at a time. The token is not stored, only its hash. */
export async function localLogin(now: number): Promise<{ statements: Stmt[]; cookie: string }> {
  const token = randomToken(32);
  return {
    cookie: `sid=${token}`,
    statements: [
      stmt(
        `INSERT INTO user (id, display_name, google_sub, email, background, created_at) VALUES (?1, ?2, ?3, ?4, NULL, ?5)
         ON CONFLICT(id) DO NOTHING`,
        DEMO_USER.id, DEMO_USER.name, DEMO_USER.sub, DEMO_USER.email, now,
      ),
      stmt(`DELETE FROM session WHERE user_id = ?1`, DEMO_USER.id),
      stmt(`INSERT INTO session (id_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)`, await hashToken(token), DEMO_USER.id, now, now + SESSION_MS),
    ],
  };
}
