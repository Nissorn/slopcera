import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { runStatements } from '~/store';
import { seedStatements } from '../../seed';

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
// Seeding is idempotent, so it is safe if storage is shared across test files.
await runStatements(env.DB, seedStatements());
