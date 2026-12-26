import type { VerificationCounts } from '~/domain';
import type { CourseContent } from '~/store';
import { type AgentBlock, type AgentLesson, type SentenceMark, agentLesson } from './lesson';
import { starterPrompt } from './prompt';

export const bundleFilename = (c: CourseContent) => `slopsera-${c.course.slug}-v${c.course.version}.md`;

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function countsLine(c: VerificationCounts): string {
  return [
    `${c.supported} supported`,
    `${c.unsupported} unsupported`,
    `${c.contradicted} contradicted`,
    plural(c.unverifiedEquations, 'unverified equation'),
    plural(c.quizDisagreements, 'quiz disagreement'),
  ].join(', ');
}

const oneLine = (s: string) => s.replace(/\s*[\n\r\u2028\u2029]\s*/g, ' ').trim();

const fenceLang = (lang: string) => (/^[\w+#.-]*$/.test(lang) ? lang : '');

function fence(code: string, lang: string): string {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}${lang}\n${code}\n${ticks}`;
}

const quote = (md: string) => md.split('\n').map((l) => (l === '' ? '>' : `> ${l}`)).join('\n');

const SENTENCE_MARK: Record<SentenceMark['status'], string> = { supported: '✓', accepted: '✓*', unsupported: '⚠' };

const LEGEND = [
  '- ✓ supported: a source chunk below backs this sentence. The chunk is cited after it.',
  '- ⚠ unsupported: no source chunk backs this sentence.',
  '- ✓* accepted: no chunk backs it, but the course creator accepted it and gave a reason.',
  '- Equations are marked ✓ when they match a chunk verbatim, and ⚠ when they are unverified or do not match.',
];

export function renderBundle(content: CourseContent, origin: string): string {
  const { course } = content;
  const lessons = content.lessons.map((l) => agentLesson(l, { answers: true }));
  const pageOf = new Map(lessons.flatMap((l) => l.passages.map((p) => [p.chunkId, p.page] as const)));
  const cites = (ids: readonly string[]) => ids.map((id) => `[${id}, p. ${pageOf.get(id as never) ?? '?'}]`).join(' ');
  const out: string[] = [];

  out.push(
    `# ${oneLine(course.title)} · Slopsera context bundle · v${course.version}`,
    '',
    `${origin}/courses/${course.slug}/ · slop check ${content.checkedAt.slice(0, 10)}: ${countsLine(course.counts)}`,
    '',
    '## Starter prompt',
    '',
    starterPrompt({ slug: course.slug, title: oneLine(course.title) }, 'bundle'),
    '',
    '## How to read the marks',
    '',
    ...LEGEND,
  );

  for (const lesson of lessons) {
    out.push('', `## Lesson ${lesson.position}: ${oneLine(lesson.title)}`, '');
    out.push(...lesson.blocks.flatMap((b) => blockLines(b, cites)));
    if (lesson.quiz.length > 0) {
      out.push('', `### Quiz: ${oneLine(lesson.title)}`);
      for (const q of lesson.quiz) {
        out.push('', `**${q.id}.** ${oneLine(q.stem)} ${cites(q.cites)}`.trimEnd(), '');
        out.push(...q.options.map((o) => `- ${o.id}. ${oneLine(o.text)}`));
      }
    }
  }

  const seen = new Set<string>();
  const chunks = lessons.flatMap((l) => l.passages).filter((p) => !seen.has(p.chunkId) && seen.add(p.chunkId));
  out.push('', '## Source chunks');
  for (const p of chunks) {
    const flagged = p.flags.length > 0 ? ` · flagged: ${p.flags.join(', ')}` : '';
    const supplied = p.sourceLabel ? ` · ${p.sourceLabel}` : '';
    out.push('', `### ${p.chunkId} · ${oneLine(p.doc)}, p. ${p.page}${flagged}${supplied}`, '', quote(p.md));
  }

  out.push('', '## Answer key');
  for (const lesson of lessons) out.push(...answerKey(lesson));
  return out.join('\n') + '\n';
}

function blockLines(b: AgentBlock, cites: (ids: readonly string[]) => string): string[] {
  switch (b.kind) {
    case 'prose':
      return b.sentences.map((s) => {
        const why = s.status === 'accepted' ? `— accepted by the creator: ${s.reason}` : s.reason ? `— ${s.reason}` : '';
        return `- ${[SENTENCE_MARK[s.status], oneLine(s.text), cites(s.cites), oneLine(why)].filter(Boolean).join(' ')}`;
      });
    case 'equation': {
      const mark = b.status === 'verbatim' ? '✓' : b.acceptedReason ? '✓*' : '⚠';
      const how =
        b.status === 'verbatim'
          ? `verbatim from ${cites(b.matched ? [b.matched] : [])}`
          : b.status === 'mismatch'
            ? 'does not match the source'
            : `${b.origin === 'derived' ? 'derived, ' : ''}unverified${b.judged ? ` (judged ${b.judged})` : ''}`;
      const accepted = b.acceptedReason ? ` — accepted by the creator: ${oneLine(b.acceptedReason)}` : '';
      return [`- ${mark} Equation: $$${oneLine(b.latex)}$$ — ${how}${accepted}`];
    }
    case 'code':
      return ['', fence(b.code, fenceLang(b.lang)), ...(b.cites.length > 0 ? [`Code cites ${cites(b.cites)}`] : []), ''];
  }
}

function answerKey(lesson: AgentLesson): string[] {
  return lesson.quiz.flatMap((q) => {
    const answer = q.options.find((o) => o.id === q.answer);
    const wrong = q.options.filter((o) => o.likelyMisconception);
    return [
      '',
      `### Lesson ${lesson.position}, ${q.id}`,
      '',
      `Answer: ${q.answer}. ${oneLine(answer?.text ?? '')}`,
      `Why: ${oneLine(q.explanation ?? '')}`,
      ...(wrong.length > 0 ? ['Likely misconceptions:', ...wrong.map((o) => `- ${o.id}: ${oneLine(o.likelyMisconception!)}`)] : []),
    ];
  });
}
