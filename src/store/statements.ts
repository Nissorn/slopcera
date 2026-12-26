export interface Stmt {
  readonly sql: string;
  readonly params: readonly (string | number | null)[];
}

export function stmt(sql: string, ...params: (string | number | null)[]): Stmt {
  return { sql, params };
}

/** Below D1 Free's 50 queries per invocation, with room for the caller's own queries. */
const MAX_STATEMENTS = 40;

export async function runStatements(db: D1Database, stmts: readonly Stmt[]): Promise<D1Result[]> {
  if (stmts.length > MAX_STATEMENTS) {
    throw new Error(`${stmts.length} statements exceed ${MAX_STATEMENTS}: a write must batch per table, not per row`);
  }
  return db.batch(stmts.map((s) => db.prepare(s.sql).bind(...s.params)));
}

function literal(v: string | number | null): string {
  if (v === null) return 'NULL';
  if (typeof v === 'number') return String(v);
  return `'${v.replaceAll("'", "''")}'`;
}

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

/**
 * The same statements as `toSqlScript`, in order, in scripts that each stay under `maxBytes`. `cf d1 raw --sql` takes
 * the script as one argument, and Linux caps one argument at 131072 bytes. D1 caps one statement at 100 KB.
 */
export function toSqlScripts(stmts: readonly Stmt[], maxBytes: number): string[] {
  const scripts: string[] = [];
  let current = '';
  for (const s of stmts) {
    const sql = toSqlScript([s]);
    const size = new TextEncoder().encode(sql).length;
    if (size > maxBytes) throw new Error(`one statement is ${size} bytes, over the ${maxBytes} byte limit: ${sql.slice(0, 80)}...`);
    if (new TextEncoder().encode(current + sql).length > maxBytes) {
      scripts.push(current);
      current = '';
    }
    current += sql;
  }
  if (current) scripts.push(current);
  return scripts;
}
