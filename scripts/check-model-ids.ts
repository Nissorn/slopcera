import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const Config = z.object({ steps: z.record(z.string(), z.object({ model: z.string().min(1), fallbackModel: z.string().min(1).optional() })) });
const steps = Object.values(Config.parse(JSON.parse(readFileSync('config/models.json', 'utf8'))).steps);
const ids = [...new Set(steps.flatMap((s) => [s.model, ...(s.fallbackModel ? [s.fallbackModel] : [])]))];

function* files(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield path;
  }
}

const leaks: string[] = [];
for (const file of files('src')) {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      for (const id of ids) if (line.includes(id)) leaks.push(`${file}:${i + 1}: model ID "${id}" belongs in config/models.json`);
    });
}

if (leaks.length > 0) {
  console.error(leaks.join('\n'));
  process.exit(1);
}
console.log(`ok: none of ${ids.length} model IDs from config/models.json appears under src/`);
