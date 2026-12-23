import { describe, expect, it } from 'vitest';
import { type Edit, blocks, check, chunks, judgeFor, quiz, recording } from './support';

const failures = async (edit: Edit, judge = judgeFor()) => (await check(edit, judge)).verification.codeChecks;

describe('a clean lesson', () => {
  it('has no code-check failures, and asks the judge once for the sentences and the quiz', async () => {
    const judge = judgeFor();
    const out = await check(undefined, judge);
    expect(out.verification).toMatchObject({
      lesson: 'one',
      codeChecks: [],
      claims: [
        { claimId: 'intro#s0', text: 'Gradient descent walks downhill.', label: 'supported', cites: ['abcdef12-p1-c0'], accepted: null },
        { claimId: 'intro#s1', text: 'It needs a step size.', label: 'supported', blockId: 'intro' },
      ],
      equations: [{ blockId: 'update', status: 'verbatim', matchedChunkId: 'abcdef12-p2-c1', judged: null, accepted: null }],
      quizzes: [{ quizItemId: 'q1', blindAnswer: 'A', agrees: true }],
    });
    expect(out.judge).toEqual({ model: 'fake/scripted', promptVersion: 'scripted' });
    expect(judge.calls).toBe(1);
  });
});

describe('citation check', () => {
  it('flags a block cite that is not a chunk of the course', async () => {
    expect(await failures((raw) => (blocks(raw)[0]!.cites = ['abcdef12-p9-c9']))).toEqual([
      { check: 'citation', path: 'blocks.0.cites.0', message: 'chunk abcdef12-p9-c9 is not a chunk of this course' },
    ]);
  });

  it('flags a quiz cite and an allowed cite that are not chunks of the course', async () => {
    const out = await failures((raw) => {
      quiz(raw)[0]!.cites = ['abcdef12-p8-c8'];
      raw.lessons[0]!.allowedCites.push('abcdef12-p7-c7');
    });
    expect(out).toEqual([
      { check: 'citation', path: 'allowedCites.2', message: 'chunk abcdef12-p7-c7 is not a chunk of this course' },
      { check: 'citation', path: 'quiz.0.cites.0', message: 'chunk abcdef12-p8-c8 is not a chunk of this course' },
    ]);
  });

  it("flags a real chunk outside this lesson's allowed set", async () => {
    expect(await failures((raw) => (raw.lessons[0]!.allowedCites = ['abcdef12-p1-c0']))).toEqual([
      { check: 'citation', path: 'blocks.1.cites.0', message: "chunk abcdef12-p2-c1 is outside this lesson's allowed set" },
    ]);
  });

  it('flags a quiz question that cites nothing, and does not ask the judge to solve it', async () => {
    const judge = recording(judgeFor());
    const out = await check((raw) => (quiz(raw)[0]!.cites = []), judge);
    expect(out.verification.codeChecks).toEqual([{ check: 'citation', path: 'quiz.0.cites', message: 'a quiz question must cite the passage that answers it' }]);
    expect(out.verification.quizzes).toEqual([{ quizItemId: 'q1', blindAnswer: null, agrees: false }]);
    expect(judge.requests[0]!.quizzes).toEqual([]);
  });
});

describe('LaTeX check', () => {
  it('flags an equation block that does not parse, with the KaTeX message', async () => {
    const out = await failures((raw) => (blocks(raw)[1]!.latex = '\\frac{1'), judgeFor({ labels: { 'update#eq': 'unsupported' } }));
    expect(out).toEqual([
      { check: 'latex', path: 'blocks.1.latex', message: expect.stringMatching(/^KaTeX parse error/) },
      { check: 'equation', path: 'blocks.1.latex', message: 'quoted equation does not appear in its cited passages' },
    ]);
  });

  it('flags math in a sentence, a quiz stem, an option, a note, and an explanation', async () => {
    const out = await failures((raw) => {
      blocks(raw)[0]!.md = 'Gradient descent walks $\\nosuchmacro$ downhill. It needs a step size.';
      quiz(raw)[0]!.stem = 'Which way, $\\bad{$?';
      quiz(raw)[0]!.options[0].text = '$\\oops$ Downhill';
      quiz(raw)[0]!.options[1].misconception.note = 'That is $\\ascent$.';
      quiz(raw)[0]!.explanation = 'It follows $\\gradient$.';
    });
    expect(out.map((f) => f.path)).toEqual([
      'blocks.0.md',
      'quiz.0.stem',
      'quiz.0.options.0.text',
      'quiz.0.options.1.misconception.note',
      'quiz.0.explanation',
    ]);
    expect(out.every((f) => f.check === 'latex' && /KaTeX parse error/.test(f.message))).toBe(true);
  });

  it("accepts a macro the course's source defines", async () => {
    const withMacro: Edit = (raw) => {
      blocks(raw)[0]!.md = 'The set $\\RR$ matters. It needs a step size.';
    };
    expect(await failures(withMacro)).toEqual([expect.objectContaining({ check: 'latex', path: 'blocks.0.md' })]);
    expect(
      await failures((raw) => {
        withMacro(raw);
        Object.assign(raw.sources[0]!, { macros: { '\\RR': '\\mathbb{R}' } });
      }),
    ).toEqual([]);
  });

  it('does not read a dollar amount as math', async () => {
    expect(await failures((raw) => (blocks(raw)[0]!.md = 'It costs $5 or $6 today. It needs a step size.'))).toEqual([]);
  });
});

describe('equation check', () => {
  const update = (latex: string, extra: Record<string, unknown> = {}): Edit => (raw) => {
    Object.assign(blocks(raw)[1]!, { latex, ...extra });
  };

  it('matches a quoted equation to its cited chunk after normalizing spacing, \\left \\right, \\, and a trailing period', async () => {
    const judge = judgeFor();
    const out = await check(update('x_{k+1}=x_k-\\eta\\,\\nabla f\\left(x_k\\right).'), judge);
    expect(out.verification.codeChecks).toEqual([]);
    expect(out.verification.equations).toEqual([{ blockId: 'update', status: 'verbatim', matchedChunkId: 'abcdef12-p2-c1', judged: null, accepted: null }]);
  });

  it('matches a quoted equation to a math span inside a text chunk', async () => {
    const out = await check((raw) => {
      chunks(raw)[0]!.md = 'Energy is $E = mc^2$ in a rest frame.';
      Object.assign(blocks(raw)[1]!, { latex: 'E=mc^2', cites: ['abcdef12-p1-c0'] });
    });
    expect(out.verification.equations[0]).toMatchObject({ status: 'verbatim', matchedChunkId: 'abcdef12-p1-c0' });
  });

  it('flags a quoted equation that differs from its cited chunks, and sends it to the judge as a claim', async () => {
    const judge = recording(judgeFor({ labels: { 'update#eq': 'supported' } }));
    const out = await check(update('x_{k+1} = x_k + \\eta \\nabla f(x_k)'), judge);
    expect(out.verification.codeChecks).toEqual([{ check: 'equation', path: 'blocks.1.latex', message: 'quoted equation does not appear in its cited passages' }]);
    expect(out.verification.equations).toEqual([{ blockId: 'update', status: 'mismatch', matchedChunkId: null, judged: 'supported', accepted: null }]);
    expect(judge.requests[0]!.claims.find((c) => c.claimId === 'update#eq')).toMatchObject({
      text: 'x_{k+1} = x_k + \\eta \\nabla f(x_k)',
      chunks: [{ id: 'abcdef12-p2-c1' }],
    });
  });

  it('leaves a derived equation unverified and judged, with no code-check failure', async () => {
    const out = await check(update('x_{k+1} = x_k + \\eta \\nabla f(x_k)', { origin: 'derived' }), judgeFor({ labels: { 'update#eq': 'unsupported' } }));
    expect(out.verification.codeChecks).toEqual([]);
    expect(out.verification.equations).toEqual([{ blockId: 'update', status: 'unverified', matchedChunkId: null, judged: 'unsupported', accepted: null }]);
  });

  it('judges a derived equation with no source passage as unsupported without asking', async () => {
    const judge = recording(judgeFor());
    const out = await check(update('y = 2x', { origin: 'derived', cites: [] }), judge);
    expect(out.verification.equations[0]).toMatchObject({ status: 'unverified', judged: 'unsupported' });
    expect(judge.requests[0]!.claims.map((c) => c.claimId)).toEqual(['intro#s0', 'intro#s1']);
  });
});

describe('quiz check', () => {
  it('flags an option whose text repeats the key as two correct options', async () => {
    expect(await failures((raw) => (quiz(raw)[0]!.options[1].text = '  DOWNHILL. '))).toEqual([
      { check: 'quiz', path: 'quiz.0.options.1.text', message: 'two options are correct' },
    ]);
  });

  it('names two wrong options with the same text', async () => {
    expect(await failures((raw) => (quiz(raw)[0]!.options[3].text = 'sideways'))).toEqual([
      { check: 'quiz', path: 'quiz.0.options.3.text', message: 'options C and D have the same text' },
    ]);
  });

  it('flags a wrong option without a misconception note', async () => {
    expect(await failures((raw) => (quiz(raw)[0]!.options[2].misconception = null))).toEqual([
      { check: 'quiz', path: 'quiz.0.options.2.misconception', message: 'a wrong option needs a misconception note' },
    ]);
  });

  it('flags a misconception note on the correct option', async () => {
    expect(await failures((raw) => (quiz(raw)[0]!.options[0].misconception = { note: 'Hm.', block: 'intro' }))).toEqual([
      { check: 'quiz', path: 'quiz.0.options.0.misconception', message: 'the correct option must not have a misconception note' },
    ]);
  });
});
