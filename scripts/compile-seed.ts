import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { z } from 'zod';
import { type AiOutcome, createExplainer, createGenerator, createIngestor, createJudge } from '~/ai';
import {
  Background,
  type Block,
  type Chunk,
  type CourseId,
  type DraftCourse,
  type Lesson,
  type LessonSlug,
  type LessonVerification,
  VerifiedCourse,
  anchorContent,
  chunkIndex,
  lessonRowId,
  normalizeSelection,
  selectionInContent,
} from '~/domain';
import { type Blocker, type LessonState, checkCourse, mergeAcceptances, parseDraftCourse, publishGate } from '~/verify';
import { scanDocument } from '../src/client/page-scan';
import { SEED_VERSION } from '../seed';
import { nodeAi, pruneRecorded } from './lib/node-ai';

const Edit = z.union([
  z.strictObject({ lesson: z.string(), block: z.string(), text: z.string().min(1), cites: z.array(z.string()).optional(), origin: z.enum(['quoted', 'derived']).optional() }),
  z.strictObject({ lesson: z.string(), block: z.string(), drop: z.literal(true) }),
  z.strictObject({ lesson: z.string(), quiz: z.string(), drop: z.literal(true) }),
]);
type Edit = z.infer<typeof Edit>;

const Curation = z.strictObject({
  slug: z.string(),
  /** Fixed so that a rerun asks for the same cache keys. Change it to compile the course again. */
  nonce: z.string(),
  background: Background,
  prerequisitesNote: z.string().nullable(),
  source: z.strictObject({ title: z.string(), url: z.url(), license: z.string() }),
  /** Human edits applied in order before the slop check: the offline form of a creator edit. */
  edits: z.array(Edit).default([]),
  /** An unsupported claim a human read and accepted. `text` must equal the claim's current text. */
  accept: z.array(z.strictObject({ lesson: z.string(), claim: z.string(), text: z.string(), reason: z.string().min(1) })).default([]),
});

const Highlights = z.array(z.strictObject({ course: z.string(), lesson: z.string(), text: z.string() }));

const [curationPath, pdfPath] = process.argv.slice(2);
if (!curationPath || !pdfPath) {
  console.error('usage: npm run seed:compile -- seed/curation/<slug>.json <paper.pdf>');
  process.exit(1);
}

const curation = Curation.parse(JSON.parse(readFileSync(curationPath, 'utf8')));
const { slug, nonce } = curation;
const recordFile = `seed/recorded/${slug}.json`;
const coursePath = `seed/courses/${slug}.json`;

function stop(message: string): never {
  console.error(message);
  process.exit(2);
}

function must<T>(what: string, out: AiOutcome<T>): T {
  if (out.kind === 'ok') return out.value;
  return stop(`${what} stopped: ${out.kind}${'message' in out ? ` ${out.message}` : ''}${'issues' in out ? ` ${out.issues.join('; ')}` : ''}`);
}

// Read: the page scan runs here, in pdfjs, as it runs in the browser.
const bytes = readFileSync(pdfPath);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const sha8 = sha256.slice(0, 8);
const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
const scanned = await scanDocument(await task.promise, OPS, slug);
await task.destroy();
const pages = scanned.pages.map(({ page, text, flags }) => ({ page, text, flags }));
mkdirSync('seed/recorded', { recursive: true });
writeFileSync(`seed/recorded/${slug}.pages.json`, `${JSON.stringify({ [sha8]: pages }, null, 2)}\n`);
console.log(`scanned ${pages.length} pages of ${pdfPath} (sha ${sha8})`);

const bucket = {
  get: async (key: string) => (key === `pdf/${sha256}` ? { body: new Response(bytes).body!, size: bytes.length } : null),
} as unknown as R2Bucket;
const { ai: live, touched } = nodeAi(recordFile, bucket);
const hasOcr = () => existsSync(recordFile) && (JSON.parse(readFileSync(recordFile, 'utf8')) as { kind: string }[]).some((r) => r.kind === 'ocr');
// The upload is the one live call made before the cache is asked. Once the OCR answer is recorded it is never needed.
const ai: typeof live = { ...live, upload: async (step, file) => (hasOcr() ? { uri: 'replayed', mimeType: file.mimeType } : live.upload(step, file)) };

const doc = must('ocr', await createIngestor(ai, bucket).ocr({ sha256, title: curation.source.title, url: curation.source.url, license: curation.source.license, pages }));
console.log(`read ${doc.chunks.length} chunks; macros: ${Object.keys(doc.macros).join(' ') || 'none'}`);

// Compile: the same generator calls the Workflow makes, with a fixed nonce.
const generator = createGenerator(ai);
const chunks = chunkIndex({ sources: [doc] });
const chunksOf = (ids: readonly string[]): Chunk[] => ids.map((id) => chunks.get(id as never)!.chunk);
const outline = must('outline', await generator.outline({ sources: [doc], background: curation.background, prerequisitesNote: curation.prerequisitesNote, nonce }));
console.log(`outline: ${outline.title}\n${outline.lessons.map((l) => `  ${l.slug} (needs ${l.prerequisites.join(', ') || 'nothing'}; ${l.allowedCites.length} chunks)`).join('\n')}`);

const lessons: Lesson[] = [];
for (const l of outline.lessons) {
  const blocks = must(`lesson ${l.slug}`, await generator.lesson({ outline: l, allowedChunks: chunksOf(l.allowedCites), macros: doc.macros, background: curation.background, nonce }));
  const quiz = must(`quiz ${l.slug}`, await generator.quiz({ lesson: { ...l, youtubeId: null, blocks }, citedChunks: chunksOf(l.allowedCites), nonce }));
  lessons.push({ ...l, youtubeId: null, blocks, quiz });
  console.log(`  compiled ${l.slug}: ${blocks.length} blocks, ${quiz.length} questions`);
}

// Curate: each edit must land on something, so a stale curation file fails loudly.
function applyEdit(all: Lesson[], edit: Edit): Lesson[] {
  const lesson = all.find((l) => l.slug === edit.lesson) ?? stop(`curation: no lesson ${edit.lesson}`);
  let next: Lesson;
  if ('quiz' in edit) {
    if (!lesson.quiz.some((q) => q.id === edit.quiz)) stop(`curation: ${edit.lesson} has no quiz item ${edit.quiz}`);
    next = { ...lesson, quiz: lesson.quiz.filter((q) => q.id !== edit.quiz) };
  } else {
    const block = lesson.blocks.find((b) => b.id === edit.block) ?? stop(`curation: ${edit.lesson} has no block ${edit.block}`);
    if ('drop' in edit) {
      next = { ...lesson, blocks: lesson.blocks.filter((b) => b !== block) };
    } else {
      const set = { cites: edit.cites ?? block.cites };
      const replaced: Block =
        block.kind === 'prose' ? { ...block, ...set, md: edit.text } : block.kind === 'equation' ? { ...block, ...set, latex: edit.text, origin: edit.origin ?? block.origin } : { ...block, ...set, code: edit.text };
      next = { ...lesson, blocks: lesson.blocks.map((b) => (b === block ? replaced : b)) };
    }
  }
  return all.map((l) => (l === lesson ? next : l));
}
const curated = curation.edits.reduce(applyEdit, lessons);
const parsed = parseDraftCourse({
  meta: { slug, title: outline.title, summary: outline.summary, tags: outline.tags, targetBackground: curation.background, prerequisitesNote: curation.prerequisitesNote },
  sources: [doc],
  lessons: curated,
});
if (!parsed.ok) stop(`the curated course is not a valid draft:\n${parsed.errors.map((e) => `  ${e.path}: ${e.message}`).join('\n')}`);
const draft: DraftCourse = parsed.course;
console.log(`applied ${curation.edits.length} edits`);

// Check: the real slop check, with the real judge.
const checks = await checkCourse(draft, createJudge(ai));
const states: { slug: LessonSlug; state: LessonState }[] = [];
const acceptedUsed = new Set<number>();
checks.forEach((check, i) => {
  const lesson = draft.lessons[i]!;
  if (check.kind !== 'checked') stop(`check ${lesson.slug} stopped: ${check.reason}: ${check.message}`);
  const mine = curation.accept.flatMap((a, n) => (a.lesson === lesson.slug ? [{ n, claimId: a.claim as never, text: a.text, reason: a.reason }] : []));
  for (const a of mine) {
    const verdict = check.verification.claims.find((c) => c.claimId === a.claimId);
    const equation = check.verification.equations.find((e) => `${e.blockId}#eq` === a.claimId);
    if (verdict?.label === 'contradicted' || equation?.judged === 'contradicted') stop(`curation: ${lesson.slug} ${a.claimId} is contradicted. Fix its text, never accept it`);
  }
  const verification = mergeAcceptances(check.verification, mine, lesson);
  for (const a of mine) {
    const taken = verification.claims.some((c) => c.claimId === a.claimId && c.accepted) || verification.equations.some((e) => `${e.blockId}#eq` === a.claimId && e.accepted);
    if (taken) acceptedUsed.add(a.n);
  }
  states.push({ slug: lesson.slug, state: { kind: 'fresh', verification, judge: check.judge, checkedAt: Date.now() } });
});
curation.accept.forEach((a, n) => {
  if (!acceptedUsed.has(n)) stop(`curation: acceptance of ${a.lesson} ${a.claim} matched no unsupported claim with that exact text`);
});

const gate = publishGate(states);
const verifications = states.map((s) => (s.state.kind === 'fresh' ? s.state.verification : null)!);
printCounts(verifications);

if (!gate.open) {
  printBlockers(gate.blockers, draft, verifications);
  stop(`\nthe publish gate is closed with ${gate.blockers.length} blockers. Add edits or acceptances to ${curationPath} and run again. Nothing was written to seed/courses.`);
}

// Keep the old time when nothing else changed, so a replay leaves the file as it was.
const previous = existsSync(coursePath) ? (JSON.parse(readFileSync(coursePath, 'utf8')) as { verification?: { checkedAt: string; lessons: unknown } }) : null;
const same = previous?.verification && JSON.stringify(previous.verification.lessons) === JSON.stringify(gate.report.lessons);
const course = VerifiedCourse.parse({ ...draft, verification: { ...gate.report, checkedAt: same ? previous.verification!.checkedAt : gate.report.checkedAt } });
writeFileSync(coursePath, `${JSON.stringify(course, null, 2)}\n`);
console.log(`wrote ${coursePath}`);

// Explain: one answer per background for every scripted highlight in this course.
const highlights = existsSync('seed/demo/highlights.json') ? Highlights.parse(JSON.parse(readFileSync('seed/demo/highlights.json', 'utf8'))).filter((h) => h.course === slug) : [];
const explainer = createExplainer(ai);
for (const h of highlights) {
  const lesson = course.lessons.find((l) => l.slug === h.lesson) ?? stop(`highlights: no lesson ${h.lesson} in ${slug}`);
  const text = normalizeSelection(h.text) ?? stop(`highlights: unusable selection "${h.text}"`);
  const inside =
    lesson.blocks.some((b) => selectionInContent(text, anchorContent(lesson, { kind: 'block', block: b.id })!)) ||
    lesson.quiz.some((q) => selectionInContent(text, anchorContent(lesson, { kind: 'quiz', item: q.id })!));
  if (!inside) stop(`highlights: "${text}" is not inside a block or question of ${h.lesson}, so the Worker would refuse it`);
  const cited = new Set<string>([...lesson.allowedCites, ...lesson.blocks.flatMap((b) => b.cites), ...lesson.quiz.flatMap((q) => q.cites)]);
  for (const background of Background.options) {
    const out = await explainer.explain({
      lessonRowId: lessonRowId(slug as CourseId, SEED_VERSION, lesson.slug),
      text,
      background,
      lesson,
      chunks: [...chunks.values()].map((c) => c.chunk).filter((c) => cited.has(c.id)),
    });
    must(`explain ${h.lesson} "${text}" for ${background}`, out);
  }
  console.log(`  explained "${text}" for ${Background.options.length} backgrounds`);
}

console.log(`pruned ${pruneRecorded(recordFile, touched)} stale rows from ${recordFile}`);

function printCounts(report: readonly LessonVerification[]) {
  const claims = report.flatMap((l) => l.claims);
  const n = (f: (c: (typeof claims)[number]) => boolean) => claims.filter(f).length;
  console.log(
    `claims ${claims.length}: supported ${n((c) => c.label === 'supported')}, unsupported ${n((c) => c.label === 'unsupported')} (accepted ${n((c) => c.label === 'unsupported' && !!c.accepted)}), contradicted ${n((c) => c.label === 'contradicted')}; ` +
      `equations ${report.flatMap((l) => l.equations).length} (not verbatim ${report.flatMap((l) => l.equations).filter((e) => e.status !== 'verbatim').length}); quiz disagreements ${report.flatMap((l) => l.quizzes).filter((q) => !q.agrees).length}`,
  );
}

function printBlockers(blockers: readonly Blocker[], course: DraftCourse, report: readonly LessonVerification[]) {
  const index = chunkIndex(course);
  const cite = (ids: readonly string[]) => ids.map((id) => `    [${id}] ${index.get(id as never)?.chunk.md.replaceAll('\n', '\n      ')}`).join('\n');
  for (const b of blockers) {
    const lesson = course.lessons.find((l) => l.slug === b.lesson);
    const v = report.find((r) => r.lesson === b.lesson);
    console.log(`\n${b.kind.toUpperCase()} in ${b.lesson}`);
    if (b.kind === 'code-check') console.log(`  ${b.failure.check} ${b.failure.path}: ${b.failure.message}`);
    else if (b.kind === 'contradicted' || b.kind === 'unsupported') {
      const claim = v?.claims.find((c) => c.claimId === b.claimId);
      const eq = v?.equations.find((e) => `${e.blockId}#eq` === b.claimId);
      const block = lesson?.blocks.find((x) => x.id === (claim?.blockId ?? eq?.blockId));
      console.log(`  claim ${b.claimId} (p=${claim?.p ?? 'n/a'}): ${claim?.text ?? (block?.kind === 'equation' ? block.latex : '')}`);
      console.log(`  cites:\n${cite(block?.cites ?? [])}`);
    } else if (b.kind === 'quiz-disagrees') {
      const q = lesson?.quiz.find((x) => x.id === b.quizItemId);
      console.log(`  ${q?.stem}\n${q?.options.map((o) => `    ${o.id}${o.id === q.correct ? '*' : ' '} ${o.text}`).join('\n')}\n  key ${q?.correct}, blind judge answered ${b.blind}\n  cites:\n${cite(q?.cites ?? [])}`);
    }
  }
}
