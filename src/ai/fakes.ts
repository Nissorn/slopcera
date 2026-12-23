import type { Block, ClaimId, ClaimLabel, OptionId, QuizItem, QuizItemId, SourceDoc } from '~/domain';
import { type AiOutcome, OFFLINE_MESSAGE } from './client';
import type { Explainer, Explanation, Generator, Judge, JudgeOutput, OutlineLesson, SourceIngestor } from './providers';

/**
 * Scripted fakes. They live in src/ (not test/) so the demo seed script (#8) and the planted-error
 * script can use them too. Rule for all fakes: an input the script does not cover THROWS,
 * so a test never passes on a silent default.
 *
 * Each fake also counts its calls, so a test can assert "no judge call for an uncited sentence"
 * through an observable number rather than call order.
 */

export interface Recorded {
  readonly calls: number;
}

const FAKE_MODEL = 'fake/scripted';

const ok = <T>(value: T): AiOutcome<T> => ({ kind: 'ok', value, modelRef: FAKE_MODEL, cached: false, usage: null });

function counter(): { count(): void; readonly calls: number } {
  let calls = 0;
  return {
    count: () => void calls++,
    get calls() {
      return calls;
    },
  };
}

function scripted<V>(table: Readonly<Record<string, V>>, key: string, what: string): V {
  if (!Object.hasOwn(table, key)) throw new Error(`scripted fake has no ${what} for "${key}"`);
  return table[key]!;
}

export function scriptedJudge(script: {
  labels: Record<ClaimId, ClaimLabel | { label: ClaimLabel; p: number; reason: string }>;
  blind: Record<QuizItemId, OptionId | null>;
  /** Return this outcome instead of answering, e.g. { kind: 'rate-limited', step: 'judge' }. */
  outcome?: Exclude<AiOutcome<never>, { kind: 'ok' }>;
}): Judge & Recorded {
  const c = counter();
  return {
    get calls() {
      return c.calls;
    },
    async judgeLesson(input) {
      c.count();
      if (script.outcome) return script.outcome;
      const output: JudgeOutput = {
        claims: input.claims.map((claim) => {
          const s = scripted(script.labels, claim.claimId, 'label');
          return typeof s === 'string'
            ? { claimId: claim.claimId, label: s, p: 1, reason: s === 'supported' ? null : 'scripted' }
            : { claimId: claim.claimId, ...s };
        }),
        quizzes: input.quizzes.map((q) => ({ quizItemId: q.quizItemId, answer: scripted(script.blind, q.quizItemId, 'blind answer') })),
      };
      return ok(output);
    },
  };
}

export function scriptedGenerator(script: {
  outline: OutlineLesson[];
  /** Keyed by lesson slug. */
  lessons: Record<string, Block[]>;
  quizzes: Record<string, QuizItem[]>;
}): Generator & Recorded {
  const c = counter();
  return {
    get calls() {
      return c.calls;
    },
    async outline() {
      c.count();
      return ok(script.outline);
    },
    async lesson({ outline }) {
      c.count();
      return ok(scripted(script.lessons, outline.slug, 'lesson'));
    },
    async quiz({ lesson }) {
      c.count();
      return ok(scripted(script.quizzes, lesson.slug, 'quiz'));
    },
  };
}

export function scriptedExplainer(script: {
  /** Keyed by highlighted text. Missing text -> { kind: 'offline' }, as a DEMO_MODE miss would be. */
  answers: Record<string, Explanation>;
}): Explainer & Recorded {
  const c = counter();
  return {
    get calls() {
      return c.calls;
    },
    async explain({ text }) {
      c.count();
      return Object.hasOwn(script.answers, text) ? ok(script.answers[text]!) : { kind: 'offline', message: OFFLINE_MESSAGE };
    },
  };
}

/** Returns the given SourceDocs by sha256: ingestion of the fixture's sources. */
export function fixtureIngestor(docs: readonly SourceDoc[]): SourceIngestor & Recorded {
  const c = counter();
  const bySha = Object.fromEntries(docs.map((d) => [d.sha256, d]));
  return {
    get calls() {
      return c.calls;
    },
    async ingest({ sha256 }) {
      c.count();
      return ok(scripted(bySha, sha256, 'source document'));
    },
  };
}
