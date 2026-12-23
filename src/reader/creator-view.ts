import {
  type ChunkId,
  type ClaimVerdict,
  type CodeCheckFailure,
  type Lesson,
  type LessonVerification,
  type VerificationCounts,
  equationClaimId,
  splitSentences,
} from '~/domain';
import type { DescribedBlocker, Passage } from '~/store';
import type { Blocker, LessonState } from '~/verify';
import { blockHtml, inlineHtml, texHtml } from './inline-md';

export type RowStatus = 'supported' | 'unsupported' | 'contradicted' | 'accepted' | 'verbatim' | 'unverified' | 'mismatch' | 'unchecked';

export interface ReportRow {
  kind: 'claim' | 'equation' | 'quiz';
  id: string;
  status: RowStatus;
  statusLabel: string;
  html: string;
  note: string | null;
  acceptedReason: string | null;
  /** Set when the creator may accept this row with a written reason. */
  acceptAs: string | null;
  passages: readonly { chunkId: string; page: number; docTitle: string; html: string }[];
}

const STATUS_LABEL: Record<RowStatus, string> = {
  supported: 'Supported',
  unsupported: 'Unsupported',
  contradicted: 'Contradicted',
  accepted: 'Accepted',
  verbatim: 'Verbatim',
  unverified: 'Unverified',
  mismatch: 'Mismatch',
  unchecked: 'Not checked',
};

function claimStatus(c: ClaimVerdict): RowStatus {
  return c.label === 'unsupported' && c.accepted ? 'accepted' : c.label;
}

/**
 * Every sentence, equation, and quiz question of the lesson, each beside its cited passages.
 * Verdicts come only from a fresh report; a stale or missing report shows every row as not checked.
 */
export function reportRows(lesson: Lesson, state: LessonState, passages: ReadonlyMap<ChunkId, Passage>): ReportRow[] {
  const fresh: LessonVerification | null = state.kind === 'fresh' ? state.verification : null;
  const sources = (cites: readonly ChunkId[]) =>
    cites.flatMap((id) => {
      const p = passages.get(id);
      return p ? [{ chunkId: id as string, page: p.chunk.page, docTitle: p.doc.title, html: blockHtml(p.chunk.md) }] : [];
    });
  const claims = new Map(fresh?.claims.map((c) => [c.claimId as string, c]));
  const equations = new Map(fresh?.equations.map((e) => [e.blockId as string, e]));
  const quizzes = new Map(fresh?.quizzes.map((q) => [q.quizItemId as string, q]));
  const unchecked = { status: 'unchecked' as const, statusLabel: STATUS_LABEL.unchecked, note: null, acceptedReason: null, acceptAs: null };

  const rows: ReportRow[] = [];
  for (const b of lesson.blocks) {
    if (b.kind === 'prose') {
      for (const s of splitSentences(b.id, b.md)) {
        const v = claims.get(s.claimId);
        const base = { kind: 'claim' as const, id: s.claimId as string, html: inlineHtml(s.md), passages: sources(b.cites) };
        if (!v) {
          rows.push({ ...base, ...unchecked });
          continue;
        }
        const status = claimStatus(v);
        rows.push({
          ...base,
          status,
          statusLabel: STATUS_LABEL[status],
          note: v.reason,
          acceptedReason: v.accepted?.reason ?? null,
          acceptAs: v.label === 'unsupported' && !v.accepted ? s.claimId : null,
        });
      }
    } else if (b.kind === 'equation') {
      const v = equations.get(b.id);
      const base = { kind: 'equation' as const, id: equationClaimId(b.id) as string, html: texHtml(b.latex, true), passages: sources(b.cites) };
      if (!v) {
        rows.push({ ...base, ...unchecked });
        continue;
      }
      const matched = v.matchedChunkId ? passages.get(v.matchedChunkId) : undefined;
      const status: RowStatus = v.status === 'verbatim' ? 'verbatim' : v.judged === 'unsupported' && v.accepted ? 'accepted' : (v.judged ?? v.status);
      const judged = v.judged ? `Judged ${v.judged}.` : '';
      rows.push({
        ...base,
        status,
        statusLabel:
          v.status === 'verbatim'
            ? `Verbatim · page ${matched?.chunk.page ?? '?'}`
            : `${v.status === 'mismatch' ? 'Mismatch' : b.origin === 'derived' ? 'Derived' : 'Unverified'} · ${STATUS_LABEL[status].toLowerCase()}`,
        note: v.status === 'mismatch' ? `The quoted equation does not match any equation in its cited passages. ${judged}` : judged || null,
        acceptedReason: v.accepted?.reason ?? null,
        acceptAs: v.judged === 'unsupported' && !v.accepted ? base.id : null,
      });
    }
  }
  for (const q of lesson.quiz) {
    const v = quizzes.get(q.id);
    const base = { kind: 'quiz' as const, id: q.id as string, html: inlineHtml(q.stem), passages: sources(q.cites) };
    if (!v) {
      rows.push({ ...base, ...unchecked });
      continue;
    }
    rows.push({
      ...base,
      status: v.agrees ? 'supported' : 'contradicted',
      statusLabel: v.agrees ? 'Answer key agrees' : 'Quiz disagreement',
      note: v.agrees ? null : `Answering from the passages alone gave ${v.blindAnswer ?? 'no answer'}; the key says ${q.correct}.`,
      acceptedReason: null,
      acceptAs: null,
    });
  }
  return rows;
}

export function codeCheckText(f: CodeCheckFailure): string {
  return `${f.check} · ${f.path}: ${f.message}`;
}

const SUBJECT_CHARS = 90;

function truncated(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > SUBJECT_CHARS ? `${flat.slice(0, SUBJECT_CHARS - 1).trimEnd()}…` : flat;
}

/** What blocks publishing, after the lesson title the page shows as a link to the lesson's report. */
export function blockerText(b: DescribedBlocker): string {
  const quoted = (fallback: string) => (b.subject === null ? fallback : `“${truncated(b.subject)}”`);
  switch (b.kind) {
    case 'unchecked':
      return 'Not checked yet.';
    case 'stale':
      return 'Edited since its last check. Check it again.';
    case 'code-check':
      return codeCheckText(b.failure);
    case 'contradicted':
      return `${quoted(b.claimId)} is contradicted by its source. Edit it.`;
    case 'quiz-disagrees':
      return `${truncated(b.subject ?? b.quizItemId)}: answering from the passages alone gave ${b.blind ?? 'no answer'}; the key says ${b.answerKey ?? '?'}.`;
    case 'unsupported':
      return `${quoted(b.claimId)} is unsupported. Edit it, or accept it with a reason.`;
  }
}

export interface GateChip {
  key: string;
  label: string;
  passed: boolean;
}

/** The hard gates as chips. Each passes when no blocker of its kind remains. */
export function gateChips(blockers: readonly Blocker[]): GateChip[] {
  const has = (test: (b: Blocker) => boolean) => blockers.some(test);
  const code = (check: CodeCheckFailure['check']) => (b: Blocker) => b.kind === 'code-check' && b.failure.check === check;
  return [
    { key: 'checked', label: 'Every lesson checked', passed: !has((b) => b.kind === 'unchecked' || b.kind === 'stale') },
    { key: 'citation', label: 'Citations resolve', passed: !has(code('citation')) },
    { key: 'latex', label: 'LaTeX renders', passed: !has(code('latex')) },
    { key: 'equation', label: 'Quoted equations match', passed: !has(code('equation')) },
    { key: 'quiz', label: 'Quiz is well formed', passed: !has(code('quiz')) },
    { key: 'contradicted', label: 'Nothing contradicted', passed: !has((b) => b.kind === 'contradicted') },
    { key: 'quiz-agrees', label: 'Quiz keys agree', passed: !has((b) => b.kind === 'quiz-disagrees') },
    { key: 'unsupported', label: 'Unsupported claims accepted', passed: !has((b) => b.kind === 'unsupported') },
  ];
}

export const STAT_TILES: readonly { key: keyof VerificationCounts; label: string; hint: string; color: string }[] = [
  { key: 'supported', label: 'Supported', hint: 'Backed by a source passage', color: 'var(--ok)' },
  { key: 'unsupported', label: 'Unsupported', hint: 'Flagged for learners once accepted', color: 'var(--warn)' },
  { key: 'contradicted', label: 'Contradicted', hint: 'Blocks publishing', color: 'var(--bad)' },
  { key: 'unverifiedEquations', label: 'Unverified equations', hint: 'Not matched to the source', color: 'var(--unv)' },
  { key: 'quizDisagreements', label: 'Quiz disagreements', hint: 'Answer key against the source', color: 'var(--bad)' },
];

export const STATE_LABEL: Record<LessonState['kind'], string> = { fresh: 'Checked', stale: 'Edited since check', unchecked: 'Not checked' };

const NOT_CHECKED = 'Not checked yet.';

/**
 * What a learner would see if the draft were published as it is. Contradicted, stale, and unchecked
 * verdicts render as unsupported: the gate keeps them from learners, so the preview shows the
 * flagged sentence instead of a state no learner page has.
 */
export function previewVerification(lesson: Lesson, state: LessonState): LessonVerification {
  if (state.kind === 'fresh') {
    const v = state.verification;
    return {
      ...v,
      claims: v.claims.map((c) => (c.label === 'contradicted' ? { ...c, label: 'unsupported', reason: 'Contradicted by its source.' } : c)),
    };
  }
  return {
    lesson: lesson.slug,
    codeChecks: [],
    claims: lesson.blocks.flatMap((b) =>
      b.kind === 'prose'
        ? splitSentences(b.id, b.md).map((s) => ({
            claimId: s.claimId,
            blockId: b.id,
            text: s.md,
            cites: b.cites,
            label: 'unsupported' as const,
            p: 1,
            reason: NOT_CHECKED,
            accepted: null,
          }))
        : [],
    ),
    equations: lesson.blocks.flatMap((b) =>
      b.kind === 'equation' ? [{ blockId: b.id, status: 'unverified' as const, matchedChunkId: null, judged: null, accepted: null }] : [],
    ),
    quizzes: lesson.quiz.map((q) => ({ quizItemId: q.id, blindAnswer: null, agrees: true })),
  };
}
