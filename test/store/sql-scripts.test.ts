import { describe, expect, it } from 'vitest';
import { stmt, toSqlScript, toSqlScripts } from '~/store';
import { seedStatements } from '../../seed';
import { seedCacheStatements } from '../../seed/cache';

const bytes = (s: string) => new TextEncoder().encode(s).length;

describe('toSqlScripts', () => {
  it('splits into scripts under the byte limit that together equal the one big script', () => {
    const stmts = Array.from({ length: 50 }, (_, i) => stmt('INSERT INTO t VALUES (?1, ?2)', i, 'é'.repeat(100)));
    const scripts = toSqlScripts(stmts, 2_000);

    expect(scripts.length).toBeGreaterThan(1);
    for (const s of scripts) expect(bytes(s)).toBeLessThanOrEqual(2_000);
    expect(scripts.join('')).toBe(toSqlScript(stmts));
  });

  it('refuses a statement that cannot fit', () => {
    expect(() => toSqlScripts([stmt('INSERT INTO t VALUES (?1)', 'x'.repeat(500))], 100)).toThrow(/over the 100 byte limit/);
  });

  it('fits all the seed statements under the argument limit of Linux, one statement at a time under the D1 limit', () => {
    const scripts = toSqlScripts([...seedStatements(), ...seedCacheStatements()], 100_000);
    for (const s of scripts) expect(bytes(s)).toBeLessThan(131_072);
    expect(scripts.join('')).toBe(toSqlScript([...seedStatements(), ...seedCacheStatements()]));
  });
});
