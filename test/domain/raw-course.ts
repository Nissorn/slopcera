/** A minimal valid VerifiedCourse as raw JSON, for tests that break one rule at a time. */
export function rawCourse() {
  const sha = 'abcdef12'.padEnd(64, '0');
  const one = {
    slug: 'one',
    title: 'One',
    prerequisites: [] as string[],
    allowedCites: ['abcdef12-p1-c0'],
    blocks: [
      { id: 'intro', kind: 'prose', cites: ['abcdef12-p1-c0'], md: 'Gradient descent walks downhill. It needs a step size.' },
      { id: 'update', kind: 'equation', origin: 'quoted', cites: ['abcdef12-p2-c1'], latex: 'x_{k+1} = x_k - \\eta \\nabla f(x_k)' },
    ],
    quiz: [
      {
        id: 'q1',
        stem: 'Which way does it step?',
        options: [
          { id: 'A', text: 'Downhill', misconception: null as { note: string; block: string } | null },
          { id: 'B', text: 'Uphill', misconception: { note: 'That is ascent.', block: 'intro' } },
          { id: 'C', text: 'Sideways', misconception: { note: 'Not along the gradient.', block: 'intro' } },
          { id: 'D', text: 'Randomly', misconception: { note: 'It is deterministic.', block: 'update' } },
        ],
        correct: 'A',
        explanation: 'It follows the negative gradient.',
        cites: ['abcdef12-p1-c0'],
      },
    ],
  };
  const two = {
    slug: 'two',
    title: 'Two',
    prerequisites: ['one'],
    allowedCites: [],
    blocks: [{ id: 'note', kind: 'prose', cites: [], md: 'Momentum helps.' }],
  };
  return {
    meta: { slug: 'mini', title: 'Mini', summary: 'A tiny course.', tags: ['mini'], targetBackground: 'cs' },
    sources: [
      {
        id: 'abcdef12',
        title: 'Primer',
        url: null,
        sha256: sha,
        pageCount: 3,
        license: 'CC-BY-4.0',
        ingest: 'hand-written',
        chunks: [
          { id: 'abcdef12-p1-c0', page: 1, ordinal: 0, kind: 'text', md: 'Gradient descent follows the negative gradient.' },
          { id: 'abcdef12-p2-c1', page: 2, ordinal: 1, kind: 'equation', md: '$$x_{k+1} = x_k - \\eta \\nabla f(x_k)$$' },
        ],
      },
    ],
    lessons: [one, two] as (typeof one)[],
    verification: {
      checkedAt: '2026-12-23T00:00:00Z',
      judge: null,
      lessons: [
        {
          lesson: 'one',
          codeChecks: [],
          claims: [
            { claimId: 'intro#s0', blockId: 'intro', text: 'Gradient descent walks downhill.', cites: ['abcdef12-p1-c0'], label: 'supported', p: 0.9, reason: null },
            { claimId: 'intro#s1', blockId: 'intro', text: 'It needs a step size.', cites: ['abcdef12-p1-c0'], label: 'supported', p: 0.9, reason: null },
          ],
          equations: [{ blockId: 'update', status: 'verbatim', matchedChunkId: 'abcdef12-p2-c1', judged: null }],
          quizzes: [{ quizItemId: 'q1', blindAnswer: 'A', agrees: true }],
        },
        {
          lesson: 'two',
          codeChecks: [],
          claims: [{ claimId: 'note#s0', blockId: 'note', text: 'Momentum helps.', cites: [], label: 'unsupported', p: 1, reason: 'Block has no citations.' }],
          equations: [],
          quizzes: [],
        },
      ],
    },
  };
}

export type RawCourse = ReturnType<typeof rawCourse>;
