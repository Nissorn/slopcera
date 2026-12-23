import { describe, expect, it } from 'vitest';
import { BlockId, splitSentences } from '~/domain';

const split = (md: string) => splitSentences(BlockId.parse('b'), md);
const texts = (md: string) => split(md).map((s) => s.md);

describe('splitSentences', () => {
  it('splits on sentence-final punctuation followed by a capital', () => {
    expect(texts('Loss falls. Does it? Yes! Then stop.')).toEqual(['Loss falls.', 'Does it?', 'Yes!', 'Then stop.']);
  });

  it('numbers sentences from zero as claim ids', () => {
    expect(split('One. Two.').map((s) => s.claimId)).toEqual(['b#s0', 'b#s1']);
  });

  it.each([
    ['a decimal', 'The rate is 3.14 per step. Next.', ['The rate is 3.14 per step.', 'Next.']],
    ['inline math', 'Set $x = 1. Y$ here. Next.', ['Set $x = 1. Y$ here.', 'Next.']],
    ['display math', 'See $$a. B$$ above. Next.', ['See $$a. B$$ above.', 'Next.']],
    ['inline code', 'Call `f. G` once. Next.', ['Call `f. G` once.', 'Next.']],
    ['a link', 'Read [this. One](http://x.y/a. B) now. Next.', ['Read [this. One](http://x.y/a. B) now.', 'Next.']],
    ['an abbreviation', 'Use a tool, e.g. Adam, here. Next.', ['Use a tool, e.g. Adam, here.', 'Next.']],
    ['Eq. and Fig.', 'Eq. 3 matches Fig. 2 closely. Next.', ['Eq. 3 matches Fig. 2 closely.', 'Next.']],
  ])('does not split inside %s', (_name, md, expected) => {
    expect(texts(md)).toEqual(expected);
  });

  it('splits on a blank line even without punctuation', () => {
    expect(texts('First paragraph\n\nSecond paragraph')).toEqual(['First paragraph', 'Second paragraph']);
  });

  it('starts a sentence at math', () => {
    expect(texts('We train. $u$ is small.')).toEqual(['We train.', '$u$ is small.']);
  });

  it('returns offsets that slice back to the sentence text', () => {
    const md = '  Alpha beta.  Gamma $d. E$ delta. ';
    for (const s of split(md)) expect(md.slice(s.start, s.end), s.claimId).toBe(s.md);
  });

  it('is deterministic and drops empty input', () => {
    expect(split('A. B.')).toEqual(split('A. B.'));
    expect(split('   ')).toEqual([]);
  });
});
