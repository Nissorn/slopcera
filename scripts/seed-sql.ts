import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { toSqlScripts } from '~/store';
import { seedStatements } from '../seed';
import { seedCacheStatements } from '../seed/cache';

// Under Linux's 131072 byte cap on one command-line argument, with room to spare.
const MAX_SCRIPT_BYTES = 100_000;
const DIR = '.generated/seed';

const scripts = toSqlScripts([...seedStatements(), ...seedCacheStatements()], MAX_SCRIPT_BYTES);
rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
scripts.forEach((sql, i) => writeFileSync(`${DIR}/${String(i).padStart(3, '0')}.sql`, sql));
console.log(`wrote ${scripts.length} scripts to ${DIR}`);
