import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createJudge } from '~/ai';
import { seedCourses } from '../seed';
import { MutationFile } from './lib/mutations';
import { nodeAi } from './lib/node-ai';
import { type PlantedResult, formatCourseMarkdown, formatSummaryMarkdown, runPlanted } from './lib/planted';

const RESULTS = 'eval/results';
const FIXTURE = 'gradient-descent-primer';

const args = process.argv.slice(2);
const resume = args.includes('--resume');
const wanted = args.filter((a) => !a.startsWith('--'));
const seeds = seedCourses();
const real = seeds.filter((c) => c.meta.slug !== FIXTURE);
const courses = wanted.length > 0 ? wanted.map((slug) => seeds.find((c) => c.meta.slug === slug) ?? fail(`no seed course ${slug}`)) : real.length > 0 ? real : seeds;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

mkdirSync(RESULTS, { recursive: true });
for (const course of courses) {
  const slug = course.meta.slug;
  const cache = `eval/cache/planted-${slug}.json`;
  // A rerun replays cached judge answers, which is not a new measurement. Resume only to finish a crashed run.
  if (!resume) rmSync(cache, { force: true });
  const mutations = MutationFile.parse(JSON.parse(readFileSync(`eval/mutations/${slug}.json`, 'utf8')));
  const { ai } = nodeAi(cache);
  console.log(`${slug}: planting ${mutations.mutations.length} errors and running the slop check with the real judge`);
  const result = await runPlanted({ course, mutations, judge: createJudge(ai) });
  writeFileSync(`${RESULTS}/${slug}.json`, `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(`${RESULTS}/${slug}.md`, formatCourseMarkdown(result));
  console.log(formatCourseMarkdown(result));
}

const all = readdirSync(RESULTS)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(`${RESULTS}/${f}`, 'utf8')) as PlantedResult);
writeFileSync(`${RESULTS}/summary.md`, formatSummaryMarkdown(all));
