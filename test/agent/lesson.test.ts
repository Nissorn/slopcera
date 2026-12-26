import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { agentLesson } from '~/agent/lesson';
import { chunkIndex } from '~/domain';
import { publishedLesson } from '~/store';
import { seedCourse } from '../../seed';

const seed = seedCourse('gradient-descent-primer');
const slug = seed!.meta.slug;
const chunks = chunkIndex(seed!);

async function projected(lesson: string, answers: boolean) {
  const reader = await publishedLesson(env.DB, slug, lesson);
  return agentLesson(reader!, { answers });
}

describe('a lesson as an agent reads it', () => {
  it('gives each prose sentence its status, cites, and the creator’s reason when accepted', async () => {
    for (const [i, lesson] of seed!.lessons.entries()) {
      const agent = await projected(lesson.slug, false);
      expect(agent).toMatchObject({ course: slug, slug: lesson.slug, title: lesson.title, position: i + 1 });
      const sentences = agent.blocks.flatMap((b) => (b.kind === 'prose' ? b.sentences : []));
      const claims = seed!.verification.lessons[i]!.claims;
      expect(sentences.map((s) => s.claimId)).toEqual(claims.map((c) => c.claimId));
      for (const s of sentences) {
        const claim = claims.find((c) => c.claimId === s.claimId)!;
        expect(s.text).toBe(claim.text);
        expect(s.cites).toEqual(claim.cites);
        expect(s.status).toBe(claim.accepted ? 'accepted' : claim.label);
        if (claim.accepted) expect(s.reason).toBe(claim.accepted.reason);
      }
    }
  });

  it('gives each equation the verdict the slop check reached', async () => {
    const all = await Promise.all(seed!.lessons.map((l) => projected(l.slug, false)));
    const equations = all.flatMap((a) => a.blocks.flatMap((b) => (b.kind === 'equation' ? [b] : [])));
    const verdicts = seed!.verification.lessons.flatMap((l) => l.equations);
    expect(equations.map((e) => [e.id, e.status, e.matched])).toEqual(verdicts.map((v) => [v.blockId, v.status, v.matchedChunkId]));
  });

  it('lists only the chunks the lesson cites, with their document and page', async () => {
    for (const lesson of seed!.lessons) {
      const agent = await projected(lesson.slug, false);
      const verdicts = seed!.verification.lessons.find((l) => l.lesson === lesson.slug)!;
      const expected = new Set([
        ...verdicts.claims.flatMap((c) => c.cites),
        ...verdicts.equations.flatMap((e) => (e.matchedChunkId ? [e.matchedChunkId] : [])),
        ...lesson.blocks.flatMap((b) => b.cites),
        ...lesson.quiz.flatMap((q) => q.cites),
      ]);
      expect(new Set(agent.passages.map((p) => p.chunkId))).toEqual(expected);
      for (const p of agent.passages) {
        const hit = chunks.get(p.chunkId)!;
        expect(p).toEqual({ chunkId: p.chunkId, doc: hit.doc.title, page: hit.chunk.page, md: hit.chunk.md, flags: hit.chunk.flags });
      }
    }
  });

  it('leaves the answer, explanation, and misconception notes out when answers are off', async () => {
    const lesson = seed!.lessons.find((l) => l.quiz.length > 0)!;
    const agent = await projected(lesson.slug, false);
    expect(agent.quiz).toHaveLength(lesson.quiz.length);
    const text = JSON.stringify(agent);
    for (const q of lesson.quiz) {
      expect(text).not.toContain(q.explanation);
      for (const o of q.options) if (o.misconception) expect(text).not.toContain(o.misconception.note);
      const shown = agent.quiz.find((x) => x.id === q.id)!;
      expect(shown.stem).toBe(q.stem);
      expect(shown.options.map((o) => o.text)).toEqual(q.options.map((o) => o.text));
      expect(shown).not.toHaveProperty('answer');
    }
  });

  it('carries the answer, explanation, and a note for each wrong option when answers are on', async () => {
    const lesson = seed!.lessons.find((l) => l.quiz.length > 0)!;
    const agent = await projected(lesson.slug, true);
    for (const q of lesson.quiz) {
      const shown = agent.quiz.find((x) => x.id === q.id)!;
      expect(shown.answer).toBe(q.correct);
      expect(shown.explanation).toBe(q.explanation);
      expect(shown.options.map((o) => o.likelyMisconception)).toEqual(q.options.map((o) => o.misconception?.note ?? null));
    }
  });

  it('counts the lesson’s own claims', async () => {
    const agent = await projected(seed!.lessons[1]!.slug, false);
    const claims = seed!.verification.lessons[1]!.claims;
    expect(agent.counts.supported).toBe(claims.filter((c) => c.label === 'supported').length);
    expect(agent.counts.unsupported).toBe(claims.filter((c) => c.label === 'unsupported').length);
  });
});
