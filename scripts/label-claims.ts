import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { createJudge } from '~/ai';
import { Chunk, ClaimLabel } from '~/domain';
import { seedCourses } from '../seed';
import {
  FallbackAnswer,
  KEYS,
  type Labels,
  type SampleItem,
  SAMPLE_SIZE,
  buildSample,
  fallbackVerdicts,
  formatLabelReport,
  judgeVerdicts,
  labelReport,
  nextToLabel,
  poolFor,
  undoLast,
} from './lib/labelling';
import { MutationFile } from './lib/mutations';
import { nodeAi } from './lib/node-ai';

const FIXTURE = 'gradient-descent-primer';
const Sample = z.array(z.object({ id: z.string(), course: z.string(), lesson: z.string(), claimId: z.string(), text: z.string(), chunks: z.array(Chunk) }));
const LabelsFile = z.object({ labels: z.record(z.string(), ClaimLabel) });

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const dir = option('dir') ?? 'eval';
const size = Number(option('size') ?? SAMPLE_SIZE);
const optionValues = new Set(['--dir', '--size', '--labeller'].flatMap((o) => option(o.slice(2)) ?? []));
const wanted = args.filter((a) => !a.startsWith('--') && !optionValues.has(a));
// A model's labels live in their own files, so they can never pass for a person's.
const labeller = args.includes('--labeller') ? option('labeller') : undefined;
if (labeller && !flag('report')) die('--labeller only reports on labels-ai.json. Add --report');
const [sampleFile, labelsFile] = [`${dir}/sample.json`, `${dir}/${labeller ? 'labels-ai' : 'labels'}.json`];
const reportName = labeller ? 'ai-agreement' : 'label-agreement';

const seeds = seedCourses();
const real = seeds.filter((c) => c.meta.slug !== FIXTURE);
const courses = wanted.length > 0 ? wanted.map((slug) => seeds.find((c) => c.meta.slug === slug) ?? die(`no seed course ${slug}`)) : real.length > 0 ? real : seeds;
const mutationsFor = (slug: string) => MutationFile.parse(JSON.parse(readFileSync(`eval/mutations/${slug}.json`, 'utf8')));

function die(message: string): never {
  console.error(message);
  process.exit(1);
}

const write = (file: string, json: unknown) => {
  mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
  writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
};

function loadSample(): SampleItem[] {
  if (existsSync(sampleFile)) return Sample.parse(JSON.parse(readFileSync(sampleFile, 'utf8'))) as SampleItem[];
  const sample = buildSample(courses.map((c) => poolFor(c, mutationsFor(c.meta.slug))), size);
  write(sampleFile, sample);
  console.log(`Saved ${sample.length} claims to ${sampleFile}. Commit it so everyone labels the same set.`);
  return sample;
}

const loadLabels = (): Labels => (existsSync(labelsFile) ? LabelsFile.parse(JSON.parse(readFileSync(labelsFile, 'utf8'))).labels : {});
const saveLabels = (labels: Labels) => write(labelsFile, { labels });

function show(item: SampleItem, done: number, total: number) {
  console.log(`\n[${done + 1}/${total}]`);
  console.log(`Claim: ${item.claimId.endsWith('#eq') ? `$$${item.text}$$` : item.text}\n`);
  console.log('Cited passages:');
  for (const c of item.chunks) console.log(`  [${c.id}, page ${c.page}] ${c.md.replaceAll('\n', '\n    ')}`);
}

async function labelInteractively(sample: SampleItem[]): Promise<void> {
  const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const ask = async (): Promise<string | undefined> => {
    process.stdout.write('\n(s)upported  (u)nsupported  (c)ontradicted  (b)ack  (q)uit > ');
    return (await lines.next()).value?.trim().toLowerCase();
  };
  console.log('Label each claim from its cited passages only.');
  console.log('  supported: the passages state the claim or directly entail it.');
  console.log('  unsupported: the passages do not say enough to establish it, or say nothing about it.');
  console.log('  contradicted: the passages state something that conflicts with it.');
  let labels = loadLabels();
  for (let item = nextToLabel(sample, labels); item; item = nextToLabel(sample, labels)) {
    show(item, Object.keys(labels).length, sample.length);
    const answer = await ask();
    if (answer === undefined || answer === 'q') break;
    if (answer === 'b') labels = undoLast(sample, labels);
    else if (KEYS[answer]) labels = { ...labels, [item.id]: KEYS[answer] };
    else console.log('Type s, u, c, b, or q.');
    saveLabels(labels);
  }
  process.stdin.pause();
}

const decision2 = (sample: SampleItem[]) => judgeVerdicts(createJudge(nodeAi(`${dir}/cache/label-judge.json`).ai), sample);

function fallback(sample: SampleItem[]) {
  const { ai, app } = nodeAi(`${dir}/cache/label-fallback.json`);
  // The client has no direct call to the fallback step, so a chat step is pointed at the registry's fallback route.
  app.registry.steps.explainer = app.registry.steps.fallback;
  return fallbackVerdicts(async (prompt) => {
    // A free model is often "temporarily rate-limited upstream" for a few seconds. Retry before giving up on the day's cap.
    for (let attempt = 1; ; attempt++) {
      const out = await ai.run({ step: 'explainer', key: [prompt.system, prompt.user[0]!.text], promptVersion: 'label-fallback-v1', prompt, output: FallbackAnswer });
      if (out.kind === 'ok') return { answer: out.value, model: out.modelRef };
      if (out.kind !== 'rate-limited' || attempt >= 5) {
        throw new Error(`the fallback model returned ${out.kind}. The free model is often overloaded upstream, and OpenRouter free allows 50 requests a day. Answered batches are cached, so rerun with --report later`);
      }
      await new Promise((resolve) => setTimeout(resolve, 10_000 * attempt));
    }
  }, sample);
}

async function report(sample: SampleItem[], labels: Labels) {
  const slugs = new Set(sample.map((i) => i.course));
  const pools = [...slugs].map((slug) => poolFor(seeds.find((c) => c.meta.slug === slug) ?? die(`sample names ${slug}, which is not a seed course`), mutationsFor(slug)));
  const mutatedIds = new Set(pools.flatMap((p) => p.mutated).filter((m) => sample.some((i) => i.id === m.id && i.text === m.text)).map((m) => m.id));
  const judged = await decision2(sample);
  // The fallback model is a free one that is often rate-limited. It must not cost the Decision 2 number.
  const compared = await fallback(sample).catch((e: unknown) => ({ unavailable: e instanceof Error ? e.message : String(e) }));
  const r = labelReport({ sample, labels, mutatedIds, labeller, models: { decision2: judged, fallback: compared } });
  write(`${dir}/results/${reportName}.json`, r);
  writeFileSync(`${dir}/results/${reportName}.md`, formatLabelReport(r));
  console.log(formatLabelReport(r));
}

const sample = loadSample();
if (!flag('report')) await labelInteractively(sample);
const labels = loadLabels();
const left = sample.filter((i) => labels[i.id] === undefined).length;
if (left > 0) {
  console.log(`${sample.length - left} of ${sample.length} claims labelled. Run again to continue.`);
  if (flag('report')) process.exit(1);
} else {
  await report(sample, labels);
}
