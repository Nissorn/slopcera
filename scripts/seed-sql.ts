/**
 * Writes the seed courses as one idempotent SQL script on stdout (`npm run seed:sql`).
 * Run with vite-node so import.meta.glob and the `~/` alias resolve.
 *
 * Deploy order: apply migrations, then execute .generated/seed.sql, then deploy.
 * The same seedStatements() run through runStatements() in test/setup/apply.ts, so tests read
 * exactly the rows production has. .generated/ is gitignored: the JSON fixture is the source.
 */
import { toSqlScript } from '~/store';
import { seedStatements } from '../seed';

process.stdout.write(toSqlScript(seedStatements()));
