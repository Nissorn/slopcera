import type { Chunk } from '~/domain';

const QUOTE_TAGS = /<\/(chunk|claim|question|block|source|note)/gi;

export const defused = (text: string) => text.replace(QUOTE_TAGS, '<\\/$1');

export const quoted = (tag: string, text: string) => `<${tag}>${defused(text)}</${tag}>`;

export const chunkTag = (c: Chunk) => `<chunk id="${c.id}" page="${c.page}">${defused(c.md)}</chunk>`;

export const passages = (chunks: readonly Chunk[]) => chunks.map(chunkTag).join('\n');

export const attr = (text: string) => text.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!);
