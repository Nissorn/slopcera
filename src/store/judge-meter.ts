const DAY = 86_400_000;

export async function reserveJudgeCall(db: D1Database, userId: string, now: number, cap: number): Promise<boolean> {
  const day = Math.floor(now / DAY);
  const [, insert] = await db.batch([
    db.prepare(`DELETE FROM judge_call WHERE user_id = ?1 AND day < ?2`).bind(userId, day),
    db
      .prepare(
        `INSERT INTO judge_call (user_id, day)
         SELECT ?1, ?2 WHERE (SELECT count(*) FROM judge_call WHERE user_id = ?1 AND day = ?2) < ?3`,
      )
      .bind(userId, day, cap),
  ]);
  return insert!.meta.changes > 0;
}
