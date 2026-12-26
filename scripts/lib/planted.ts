import type { Judge } from '~/ai';
import { DraftCourse, type LessonSlug, type LessonVerification, type VerifiedCourse, equationClaimId } from '~/domain';
import { VERIFIER_VERSION, type Acceptance, type Blocker, checkCourse, mergeAcceptances, publishGate } from '~/verify';
import { type MutationFile, type Planted, type Target, applyMutations, targetKey } from './mutations';

export type Detector = 'code' | 'judge';

/** What a blocker points at. Code checks on prose report a block, not a sentence. */
export type Scope =
  | { kind: 'claim'; block: string; claimId: string }
  | { kind: 'equation'; block: string }
  | { kind: 'quiz'; quiz: string }
  | { kind: 'block'; block: string }
  | { kind: 'lesson' };

export interface Flag {
  lesson: string;
  scope: Scope;
  detector: Detector;
  blocker: Blocker['kind'];
  message: string;
}

export const scopeKey = (f: Pick<Flag, 'lesson' | 'scope'>): string => {
  const s = f.scope;
  const at = s.kind === 'claim' ? `claim:${s.claimId}` : s.kind === 'equation' ? `eq:${s.block}` : s.kind === 'quiz' ? `quiz:${s.quiz}` : s.kind === 'block' ? `block:${s.block}` : 'lesson';
  return `${f.lesson}/${at}`;
};

/** A flag on the planted item itself, or a code check on the block that holds it. */
export function hits(flag: Flag, planted: Target): boolean {
  if (flag.lesson !== planted.lesson) return false;
  const s = flag.scope;
  switch (planted.kind) {
    case 'claim':
      return (s.kind === 'claim' && s.claimId === planted.claimId) || (s.kind === 'block' && s.block === planted.block);
    case 'equation':
      return (s.kind === 'equation' || s.kind === 'block') && s.block === planted.block;
    case 'quiz':
      return s.kind === 'quiz' && s.quiz === planted.quiz;
  }
}

export interface PlantedOutcome {
  id: string;
  type: string;
  target: Target;
  caught: boolean;
  detectors: Detector[];
  messages: string[];
  /** The unmutated course already had a flag on this item, so the catch says little about the mutation. */
  flaggedInBaseline: boolean;
}

export interface FalseAlarm {
  item: string;
  detectors: Detector[];
  messages: string[];
  /** The unmutated course is flagged here too. */
  inBaseline: boolean;
}

export interface Tally {
  planted: number;
  caught: number;
  missed: number;
  caughtByCode: number;
  caughtByJudge: number;
}

export interface Summary {
  items: number;
  planted: number;
  caught: number;
  missed: number;
  catchRate: number | null;
  falseAlarms: number;
  falseAlarmsInBaseline: number;
  falseAlarmRate: number | null;
  baselineFlagged: number;
  caughtAlreadyFlaggedInBaseline: number;
  byType: Record<string, Tally>;
  byDetector: Record<Detector, { caught: number; caughtOnlyHere: number; falseAlarms: number }>;
}

const ratio = (n: number, d: number) => (d === 0 ? null : n / d);
const detectorsOf = (flags: readonly Flag[]): Detector[] => (['code', 'judge'] as const).filter((d) => flags.some((f) => f.detector === d));

function groupByItem(flags: readonly Flag[]): Map<string, Flag[]> {
  const byItem = new Map<string, Flag[]>();
  for (const f of flags) byItem.set(scopeKey(f), [...(byItem.get(scopeKey(f)) ?? []), f]);
  return byItem;
}

export function summarize(
  outcomes: readonly PlantedOutcome[],
  falseAlarms: readonly FalseAlarm[],
  items: number,
  baselineFlagged: number,
): Summary {
  const byType: Record<string, Tally> = {};
  for (const o of outcomes) {
    const t = (byType[o.type] ??= { planted: 0, caught: 0, missed: 0, caughtByCode: 0, caughtByJudge: 0 });
    t.planted++;
    if (o.caught) t.caught++;
    else t.missed++;
    if (o.detectors.includes('code')) t.caughtByCode++;
    if (o.detectors.includes('judge')) t.caughtByJudge++;
  }
  const caught = outcomes.filter((o) => o.caught).length;
  const detector = (d: Detector) => ({
    caught: outcomes.filter((o) => o.detectors.includes(d)).length,
    caughtOnlyHere: outcomes.filter((o) => o.detectors.length === 1 && o.detectors[0] === d).length,
    falseAlarms: falseAlarms.filter((a) => a.detectors.includes(d)).length,
  });
  const unplanted = items - outcomes.length;
  return {
    items,
    planted: outcomes.length,
    caught,
    missed: outcomes.length - caught,
    catchRate: ratio(caught, outcomes.length),
    falseAlarms: falseAlarms.length,
    falseAlarmsInBaseline: falseAlarms.filter((a) => a.inBaseline).length,
    falseAlarmRate: ratio(falseAlarms.length, unplanted),
    baselineFlagged,
    caughtAlreadyFlaggedInBaseline: outcomes.filter((o) => o.caught && o.flaggedInBaseline).length,
    byType,
    byDetector: { code: detector('code'), judge: detector('judge') },
  };
}

/** `flags` come from the mutated course and `baselineFlags` from the unmutated one. */
export function scorePlanted(input: { planted: readonly Planted[]; flags: readonly Flag[]; baselineFlags: readonly Flag[]; items: number }) {
  const outcomes = input.planted.map((p): PlantedOutcome => {
    const own = input.flags.filter((f) => hits(f, p.target));
    return {
      id: p.id,
      type: p.type,
      target: p.target,
      caught: own.length > 0,
      detectors: detectorsOf(own),
      messages: own.map((f) => f.message),
      flaggedInBaseline: input.baselineFlags.some((f) => hits(f, p.target)),
    };
  });
  const baselineItems = new Set(input.baselineFlags.map(scopeKey));
  const stray = input.flags.filter((f) => !input.planted.some((p) => hits(f, p.target)));
  const falseAlarms = [...groupByItem(stray)].map(([item, fs]): FalseAlarm => ({
    item,
    detectors: detectorsOf(fs),
    messages: fs.map((f) => f.message),
    inBaseline: baselineItems.has(item),
  }));
  return { outcomes, falseAlarms, summary: summarize(outcomes, falseAlarms, input.items, groupByItem(input.baselineFlags).size) };
}

function flagsFor(course: DraftCourse, verification: readonly LessonVerification[], blockers: readonly Blocker[]): Flag[] {
  const lessons = new Map(course.lessons.map((l) => [l.slug as string, l]));
  const verdicts = new Map(verification.map((v) => [v.lesson as string, v]));
  return blockers.map((b): Flag => {
    const lesson = lessons.get(b.lesson)!;
    const base = { lesson: b.lesson as string, blocker: b.kind };
    switch (b.kind) {
      case 'code-check': {
        const path = b.failure.path.split('.');
        const at = Number(path[1]);
        const scope: Scope =
          path[0] === 'blocks' && lesson.blocks[at]
            ? lesson.blocks[at]!.kind === 'equation'
              ? { kind: 'equation', block: lesson.blocks[at]!.id }
              : { kind: 'block', block: lesson.blocks[at]!.id }
            : path[0] === 'quiz' && lesson.quiz[at]
              ? { kind: 'quiz', quiz: lesson.quiz[at]!.id }
              : { kind: 'lesson' };
        return { ...base, scope, detector: 'code', message: `${b.failure.check}: ${b.failure.message}` };
      }
      case 'quiz-disagrees':
        return { ...base, scope: { kind: 'quiz', quiz: b.quizItemId }, detector: 'judge', message: `blind solver answered ${b.blind ?? 'nothing'}` };
      case 'contradicted':
      case 'unsupported': {
        const claim = verdicts.get(b.lesson)!.claims.find((c) => c.claimId === b.claimId);
        if (!claim) {
          const block = b.claimId.slice(0, b.claimId.indexOf('#'));
          return { ...base, scope: { kind: 'equation', block }, detector: 'judge', message: `judge: ${b.kind}` };
        }
        // An uncited sentence is unsupported without a judge call.
        return {
          ...base,
          scope: { kind: 'claim', block: claim.blockId, claimId: claim.claimId },
          detector: claim.cites.length === 0 ? 'code' : 'judge',
          message: `${b.kind}: ${claim.reason ?? ''}`.trim(),
        };
      }
      case 'unchecked':
      case 'stale':
        throw new Error(`lesson ${b.lesson} was ${b.kind} after a fresh check`);
    }
  });
}

interface GateRun {
  flags: Flag[];
  items: number;
  judges: Set<string>;
}

/** Runs the slop check and the publish gate on a course the way the web publish step does, with the seed's accepted sentences carried over. */
async function gate(course: DraftCourse, accepted: ReadonlyMap<string, Acceptance[]>, judge: Judge): Promise<GateRun> {
  const checks = await checkCourse(course, judge);
  const judges = new Set<string>();
  const lessons = course.lessons.map((lesson, i) => {
    const check = checks[i]!;
    if (check.kind !== 'checked') throw new Error(`lesson ${lesson.slug}: the judge was unavailable (${check.reason}): ${check.message}`);
    if (check.judge) judges.add(check.judge.model);
    return {
      slug: lesson.slug as LessonSlug,
      state: {
        kind: 'fresh' as const,
        verification: mergeAcceptances(check.verification, accepted.get(lesson.slug) ?? [], lesson),
        judge: check.judge,
        checkedAt: 0,
      },
    };
  });
  const result = publishGate(lessons);
  const verification = lessons.map((l) => l.state.verification);
  const items = verification.reduce((n, v) => n + v.claims.length + v.equations.length + v.quizzes.length, 0);
  return { flags: result.open ? [] : flagsFor(course, verification, result.blockers), items, judges };
}

function acceptances(course: VerifiedCourse): Map<string, Acceptance[]> {
  const latex = (lesson: string, block: string) => {
    const b = course.lessons.find((l) => l.slug === lesson)?.blocks.find((x) => x.id === block);
    return b?.kind === 'equation' ? b.latex : '';
  };
  return new Map(
    course.verification.lessons.map((v) => [
      v.lesson as string,
      [
        ...v.claims.flatMap((c) => (c.accepted ? [{ claimId: c.claimId, text: c.text, reason: c.accepted.reason }] : [])),
        ...v.equations.flatMap((e) => (e.accepted ? [{ claimId: equationClaimId(e.blockId), text: latex(v.lesson, e.blockId), reason: e.accepted.reason }] : [])),
      ],
    ]),
  );
}

export interface PlantedResult {
  course: string;
  date: string;
  verifierVersion: string;
  judgePromptVersion: string;
  /** Models the judge reported across both runs. */
  judgeModels: string[];
  outcomes: PlantedOutcome[];
  falseAlarms: FalseAlarm[];
  baselineFlags: { item: string; detectors: Detector[]; messages: string[] }[];
  summary: Summary;
}

export async function runPlanted(input: { course: VerifiedCourse; mutations: MutationFile; judge: Judge; date?: Date }): Promise<PlantedResult> {
  if (input.mutations.course !== input.course.meta.slug) {
    throw new Error(`mutations are for ${input.mutations.course}, not ${input.course.meta.slug}`);
  }
  const accepted = acceptances(input.course);
  const draft = DraftCourse.parse(input.course);
  const { course: mutated, planted } = applyMutations(draft, input.mutations);

  const baseline = await gate(draft, accepted, input.judge);
  const run = await gate(mutated, accepted, input.judge);
  const scored = scorePlanted({ planted, flags: run.flags, baselineFlags: baseline.flags, items: run.items });
  return {
    course: input.course.meta.slug,
    date: (input.date ?? new Date()).toISOString(),
    verifierVersion: VERIFIER_VERSION,
    judgePromptVersion: input.judge.promptVersion,
    judgeModels: [...new Set([...baseline.judges, ...run.judges])].sort(),
    outcomes: scored.outcomes,
    falseAlarms: scored.falseAlarms,
    baselineFlags: [...groupByItem(baseline.flags)].map(([item, fs]) => ({ item, detectors: detectorsOf(fs), messages: fs.map((f) => f.message) })),
    summary: scored.summary,
  };
}

/** All courses in one number. Items and baseline flags add up across courses. */
export function combine(results: readonly PlantedResult[]): Summary {
  return summarize(
    results.flatMap((r) => r.outcomes),
    results.flatMap((r) => r.falseAlarms),
    results.reduce((n, r) => n + r.summary.items, 0),
    results.reduce((n, r) => n + r.summary.baselineFlagged, 0),
  );
}

const pct = (r: number | null) => (r === null ? 'n/a' : `${(r * 100).toFixed(0)}%`);

function table(s: Summary): string[] {
  return [
    '| Error type | Planted | Caught | Missed | By code check | By judge |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...Object.entries(s.byType).map(([type, t]) => `| ${type} | ${t.planted} | ${t.caught} | ${t.missed} | ${t.caughtByCode} | ${t.caughtByJudge} |`),
    `| **All** | ${s.planted} | ${s.caught} | ${s.missed} | ${s.byDetector.code.caught} | ${s.byDetector.judge.caught} |`,
  ];
}

function headline(s: Summary): string[] {
  return [
    `- Caught ${s.caught} of ${s.planted} planted errors (${pct(s.catchRate)}). Missed ${s.missed}.`,
    `- Raised by mistake: ${s.falseAlarms} of ${s.items - s.planted} unplanted items (${pct(s.falseAlarmRate)}). Of those, ${s.falseAlarmsInBaseline} also flagged the unmutated course.`,
    `- Unmutated course: ${s.baselineFlagged} flagged item(s).`,
    `- Caught only by the code check: ${s.byDetector.code.caughtOnlyHere}. Caught only by the judge: ${s.byDetector.judge.caughtOnlyHere}. Code check false alarms: ${s.byDetector.code.falseAlarms}. Judge false alarms: ${s.byDetector.judge.falseAlarms}.`,
    `- Catches that were already flagged on the unmutated course, so they say little about the mutation: ${s.caughtAlreadyFlaggedInBaseline}.`,
  ];
}

export function formatCourseMarkdown(r: PlantedResult): string {
  const missed = r.outcomes.filter((o) => !o.caught);
  return [
    `# Planted-error check: ${r.course}`,
    '',
    `Date: ${r.date}. Judge model: ${r.judgeModels.join(', ') || 'none called'}. Judge prompt ${r.judgePromptVersion}. Verifier ${r.verifierVersion}.`,
    '',
    ...headline(r.summary),
    '',
    ...table(r.summary),
    '',
    '## Missed',
    '',
    ...(missed.length > 0 ? missed.map((o) => `- ${o.id} (${o.type}, ${targetKey(o.target)})`) : ['None.']),
    '',
    '## Raised by mistake',
    '',
    ...(r.falseAlarms.length > 0 ? r.falseAlarms.map((a) => `- ${a.item} by ${a.detectors.join(' and ')}${a.inBaseline ? ' (also on the unmutated course)' : ''}: ${a.messages[0] ?? ''}`) : ['None.']),
    '',
  ].join('\n');
}

export function formatSummaryMarkdown(results: readonly PlantedResult[]): string {
  const all = combine(results);
  return [
    '# Planted-error accuracy',
    '',
    `Courses: ${results.map((r) => r.course).join(', ')}.`,
    ...results.map((r) => `- ${r.course}: ${r.date}, judge ${r.judgeModels.join(', ') || 'none called'}, caught ${r.summary.caught} of ${r.summary.planted}, raised by mistake ${r.summary.falseAlarms}.`),
    '',
    ...headline(all),
    '',
    ...table(all),
    '',
    'How to read it: a planted error counts as caught when the publish gate blocks on that item. A quoted equation that is altered always fails the exact-match code check, so those rows measure the code check, not the judge. Counts are small, so a single item moves a rate by several points. The mutations were hand-written by the team that wrote the checks.',
    '',
  ].join('\n');
}
