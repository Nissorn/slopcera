import { createJudge } from '~/ai';
import { seedCourses } from '../seed';
import { plantedDraft, plantedPlan, plantedSlug } from '../seed/demo/planted';
import { nodeAi } from './lib/node-ai';
import { checkVariants, demoProblems } from './lib/planted-check';

// Records the judge's answer for every combination of planted and restored blocks of the planted draft, so the
// demo runs from `ai_cache` with every provider unreachable. Rerunning replays recorded answers without calls.
const plan = plantedPlan();
const course = seedCourses().find((c) => c.meta.slug === plan.course);
if (!course) throw new Error(`seed/demo/planted.json names course ${plan.course}, which is not in seed/courses`);

const planted = plantedDraft(course, plan);
const file = `seed/recorded/${plantedSlug(plan.course)}.json`;
const variants = await checkVariants(planted, createJudge(nodeAi(file).ai));

for (const v of variants) {
  const labels = [
    ...v.verification.claims.map((c) => `${c.claimId}=${c.label}`),
    ...v.verification.equations.map((e) => `${e.blockId}#eq=${e.judged ?? e.status}`),
    ...v.verification.quizzes.map((q) => `${q.quizItemId}=${q.agrees ? 'agrees' : 'disagrees'}`),
  ];
  console.log(`restored [${v.restored.join(', ')}] gate ${v.gate.open ? 'open' : 'closed'}: ${labels.join(' ')}`);
}

const problems = demoProblems(planted, variants);
if (problems.length > 0) {
  console.error(`\nThe planted demo does not work with ${file}:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`\nRecorded ${variants.length} variants to ${file}. Planted blocks are flagged red and the restored lesson opens the gate.`);
