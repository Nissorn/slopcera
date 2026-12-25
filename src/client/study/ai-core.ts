// Not imported from ~/mcp: that module pulls in the server, and this file ships to the browser.
export const MCP_ROUTE = '/mcp';

export const mcpUrl = (origin: string): string => `${origin}${MCP_ROUTE}`;

export const bundleHref = (slug: string): string => `/api/courses/${encodeURIComponent(slug)}/bundle.md`;
