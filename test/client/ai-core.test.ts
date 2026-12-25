import { describe, expect, it } from 'vitest';
import { bundleHref, mcpUrl } from '~/client/study/ai-core';

describe('the links the Use with my AI dialog shows', () => {
  it('puts the MCP server at /mcp on the origin the learner is browsing', () => {
    expect(mcpUrl('http://localhost:8787')).toBe('http://localhost:8787/mcp');
    expect(mcpUrl('https://slopcera.nskrvyt.workers.dev')).toBe('https://slopcera.nskrvyt.workers.dev/mcp');
  });

  it('points the download at the bundle route of the course', () => {
    expect(bundleHref('pinns-intro')).toBe('/api/courses/pinns-intro/bundle.md');
  });
});
