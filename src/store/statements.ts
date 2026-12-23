export interface Stmt {
  readonly sql: string;
  readonly params: readonly (string | number | null)[];
}

export function stmt(sql: string, ...params: (string | number | null)[]): Stmt {
  return { sql, params };
}

/** Below D1 Free's 50 queries per invocation, with room for the caller's own queries. */
const MAX_STATEMENTS = 40;

export async function runStatements(db: D1Database, stmts: readonly Stmt[]): Promise<void> {
  if (stmts.length > MAX_STATEMENTS) {
    throw new Error(`${stmts.length} statements exceed ${MAX_STATEMENTS}: a write must batch per table, not per row`);
  }
  await db.batch(stmts.map((s) => db.prepare(s.sql).bind(...s.params)));
}

function literal(v: string | number | null): string {
  if (v === null) return 'NULL';
  if (typeof v === 'number') return String(v);
  return `'${v.replaceAll("'", "''")}'`;
}

/** Inline params as SQL literals ('' escaping, NULL). Used only on the parsed seed fixture. */
export function toSqlScript(stmts: readonly Stmt[]): string {
  return stmts
    .map((s) =>
      s.sql.replace(/\?(\d+)/g, (_, n: string) => {
        const i = Number(n) - 1;
        if (i >= s.params.length) throw new Error(`?${n} has no parameter in: ${s.sql}`);
        return literal(s.params[i]!);
      }),
    )
    .map((sql) => `${sql.trim()};\n`)
    .join('');
}
