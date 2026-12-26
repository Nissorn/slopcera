import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { runStatements } from '~/store';
import { seedStatements } from '../../seed';

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
// Seeding is idempotent, so it is safe if storage is shared across test files. One batch per seed course.
const statements = seedStatements();
for (let i = 0; i < statements.length; i += 40) await runStatements(env.DB, statements.slice(i, i + 40));
