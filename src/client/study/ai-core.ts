import { MCP_PATH } from '~/agent/prompt';

export const mcpUrl = (origin: string): string => `${origin}${MCP_PATH}`;

export const bundleHref = (slug: string): string => `/api/courses/${encodeURIComponent(slug)}/bundle.md`;
