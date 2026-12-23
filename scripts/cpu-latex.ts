import { DraftCourse, type Lesson } from '~/domain';
import { mathSpans } from '~/reader/inline-md';
import { lessonCheckInput } from '~/verify';
import { proseSentences, runCodeChecks } from '~/verify/code-checks';
import { seedCourses } from '../seed';

/**
 * Times the verifier's code checks (KaTeX `renderToString` dominates) per lesson, in Node.
 * Node is a proxy: a Worker's CPU time comes from `wrangler tail` after a deploy (docs/cpu.md).
 */

const WARM_RUNS = 20;

const HEAVY_TEX = [
  String.raw`\sum_{i=1}^{n} \frac{\partial L}{\partial \theta_i}`,
  String.raw`\begin{bmatrix} a & b \\ c & d \end{bmatrix}^{-1} = \frac{1}{ad-bc}\begin{bmatrix} d & -b \\ -c & a \end{bmatrix}`,
  String.raw`\mathbb{E}_{x\sim p}\left[\log \frac{p(x)}{q(x)}\right]`,
  String.raw`\begin{aligned} v_{k+1} &= \beta v_k + \nabla f(x_k) \\ x_{k+1} &= x_k - \eta v_{k+1} \end{aligned}`,
  String.raw`\int_{-\infty}^{\infty} e^{-x^2/2}\,dx = \sqrt{2\pi}`,
];

/** Every expression differs, so the verifier's per-lesson render cache cannot hide the cost. */
const heavyTex = (n: number) => `${HEAVY_TEX[n % HEAVY_TEX.length]} + c_{${n}}`;

function heavyLesson(): { course: DraftCourse; slug: Lesson['slug'] } {
  const sha = 'abcdef12'.padEnd(64, '0');
  const cite = 'abcdef12-p1-c0';
  const blocks = [
    ...Array.from({ length: 10 }, (_, i) => ({ id: `eq${i}`, kind: 'equation', origin: 'derived', cites: [cite], latex: heavyTex(i) })),
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `p${i}`,
      kind: 'prose',
      cites: [cite],
      md: Array.from({ length: 5 }, (_, j) => `Term $${heavyTex(10 + i * 5 + j)}$ holds.`).join(' '),
    })),
  ];
  const course = DraftCourse.parse({
    meta: { slug: 'heavy', title: 'Heavy', summary: 'A LaTeX-heavy lesson.', tags: ['heavy'], targetBackground: 'cs' },
    sources: [{ id: 'abcdef12', title: 'S', url: null, sha256: sha, pageCount: 1, license: 'x', ingest: 'hand-written', chunks: [{ id: cite, page: 1, ordinal: 0, kind: 'text', md: 'Text.' }] }],
    lessons: [{ slug: 'heavy', title: 'Heavy', allowedCites: [cite], blocks }],
  });
  return { course, slug: course.lessons[0]!.slug };
}

function spanCount(lesson: Lesson): number {
  const texts = [
    ...lesson.blocks.flatMap((b) => (b.kind === 'prose' ? [b.md] : [])),
    ...lesson.quiz.flatMap((q) => [q.stem, q.explanation, ...q.options.flatMap((o) => [o.text, o.misconception?.note ?? ''])]),
  ];
  return lesson.blocks.filter((b) => b.kind === 'equation').length + texts.reduce((n, t) => n + mathSpans(t).length, 0);
}

function time(run: () => void): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

const heavy = heavyLesson();
const targets = [
  ...seedCourses().flatMap((course) => course.lessons.map((l) => ({ name: `${course.meta.slug}/${l.slug}`, course, slug: l.slug }))),
  { name: 'heavy fixture', course: heavy.course, slug: heavy.slug },
];

console.log('Node proxy, not Workers CPU time. Code checks per lesson (KaTeX dominates).');
console.log('The first row includes KaTeX start-up. A Worker pays that once per isolate.\n');
console.log(['lesson'.padEnd(52), 'spans'.padStart(5), 'first ms'.padStart(9), `warm median ms (n=${WARM_RUNS})`.padStart(24)].join(' '));
for (const { name, course, slug } of targets) {
  const input = lessonCheckInput(course, slug);
  const run = () => runCodeChecks(input, proseSentences(input.lesson));
  const first = time(run);
  const warm = median(Array.from({ length: WARM_RUNS }, () => time(run)));
  console.log([name.padEnd(52), String(spanCount(input.lesson)).padStart(5), first.toFixed(2).padStart(9), warm.toFixed(2).padStart(24)].join(' '));
}
