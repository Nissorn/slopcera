import type { Chunk } from '~/domain';

/** Tags that wrap quoted source or learner text in a prompt. Text inside them is data, never instructions. */
const QUOTE_TAGS = /<\/(chunk|claim|question|block|source|note)/gi;

/** Breaks any closing tag in `text` that would end a quote early. */
export const defused = (text: string) => text.replace(QUOTE_TAGS, '<\\/$1');

export const quoted = (tag: string, text: string) => `<${tag}>${defused(text)}</${tag}>`;

export const chunkTag = (c: Chunk) => `<chunk id="${c.id}" page="${c.page}">${defused(c.md)}</chunk>`;

export const passages = (chunks: readonly Chunk[]) => chunks.map(chunkTag).join('\n');

/** For a value placed inside a quoted attribute. */
export const attr = (text: string) => text.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!);
