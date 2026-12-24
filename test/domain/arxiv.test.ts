import { describe, expect, it } from 'vitest';
import { arxivId } from '~/domain/arxiv';

describe('arxivId', () => {
  it.each([
    ['2401.01234v2', '2401.01234v2'],
    ['  2401.01234 ', '2401.01234'],
    ['hep-th/9901001', 'hep-th/9901001'],
    ['arXiv:math.GT/0309136v1', 'math.GT/0309136v1'],
    ['https://arxiv.org/abs/2401.01234v2', '2401.01234v2'],
    ['https://www.arxiv.org/pdf/2401.01234.pdf', '2401.01234'],
    ['http://arxiv.org/abs/hep-th/9901001?context=hep-th', 'hep-th/9901001'],
  ])('reads %s', (input, id) => {
    expect(arxivId(input)).toBe(id);
  });

  it.each(['', 'a paper', '2401.1', 'https://example.com/abs/2401.01234', 'https://arxiv.org/list/cs.LG/recent', '../2401.01234'])(
    'refuses %j',
    (input) => {
      expect(arxivId(input)).toBeNull();
    },
  );
});
