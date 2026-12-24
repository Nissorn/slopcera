import type { PageFlag } from '~/domain/compile';

const SHOWN_PAGES = 8;

const TEXT: Record<PageFlag, { one: string; many: string }> = {
  'scanned-page': { one: 'looks scanned', many: 'look scanned' },
  'hidden-text': { one: 'has invisible text', many: 'have invisible text' },
  'injection-pattern': { one: 'has text that looks like instructions to an AI', many: 'have text that looks like instructions to an AI' },
};

/** "Pages 3, 4 look scanned". A long list is cut after a few pages so the line stays readable. */
export function warningText(flag: PageFlag, pages: readonly number[]): string {
  const shown = pages.slice(0, SHOWN_PAGES).join(', ');
  const more = pages.length > SHOWN_PAGES ? ` and ${pages.length - SHOWN_PAGES} more` : '';
  const { one, many } = TEXT[flag];
  return pages.length === 1 ? `Page ${shown} ${one}` : `Pages ${shown}${more} ${many}`;
}
