import { describe, expect, it } from 'vitest';
import { warningText } from '~/client/scan-warning';

describe('warningText', () => {
  it('names one page in the singular', () => {
    expect(warningText('hidden-text', [7])).toBe('Page 7 has invisible text');
    expect(warningText('injection-pattern', [2])).toBe('Page 2 has text that looks like instructions to an AI');
  });

  it('lists several pages in the plural', () => {
    expect(warningText('scanned-page', [3, 4])).toBe('Pages 3, 4 look scanned');
  });

  it('cuts a long list after eight pages', () => {
    const pages = Array.from({ length: 12 }, (_, i) => i + 1);
    expect(warningText('scanned-page', pages)).toBe('Pages 1, 2, 3, 4, 5, 6, 7, 8 and 4 more look scanned');
  });
});
