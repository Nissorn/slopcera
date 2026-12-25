import { describe, expect, it } from 'vitest';

const sources = {
  ...import.meta.glob('/src/mcp/**/*.ts', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('/src/agent/**/*.ts', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;

describe('the MCP server and the agent view', () => {
  it('scans the files it is meant to guard', () => {
    const files = Object.keys(sources);
    expect(files).toContain('/src/mcp/tools.ts');
    expect(files).toContain('/src/mcp/tool.ts');
    expect(files).toContain('/src/agent/lesson.ts');
  });

  it('never mentions publishDraft, the one function that publishes a course', () => {
    const offenders = Object.entries(sources)
      .filter(([, text]) => text.includes('publishDraft'))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });
});
