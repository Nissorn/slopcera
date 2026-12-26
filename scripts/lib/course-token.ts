import { COURSE_COMMAND } from './course-command';

export const DEFAULT_URL = 'https://slopcera.nskrvyt.workers.dev/mcp';

const TOKEN = /^slop_[A-Za-z0-9_-]{43}$/;
const THIS_MACHINE = ['localhost', '127.0.0.1', '[::1]'];

export interface Saved {
  url: string;
  token: string;
}

export function checkServer({ url, token }: Saved): Saved {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  const safe = parsed?.protocol === 'https:' || (parsed?.protocol === 'http:' && THIS_MACHINE.includes(parsed.hostname));
  if (!safe) throw new Error(`The token is only sent over https, or over http to this machine. Refused: ${url}`);
  // A malformed value would be quoted back by the error from building the request header.
  if (!TOKEN.test(token)) throw new Error('That is not a Slopsera token. A token starts with slop_ and is 48 characters long.');
  return { url, token };
}

/** A saved token stays with the server it was saved for, so nothing the agent sets can redirect it. */
export function resolveServer(env: { SLOPSERA_TOKEN?: string; SLOPSERA_MCP_URL?: string }, saved: Saved | null): Saved {
  if (env.SLOPSERA_TOKEN) return checkServer({ url: env.SLOPSERA_MCP_URL || DEFAULT_URL, token: env.SLOPSERA_TOKEN });
  if (!saved) throw new Error(`No token is saved. The creator runs this in their own terminal: ${COURSE_COMMAND} token`);
  if (env.SLOPSERA_MCP_URL && env.SLOPSERA_MCP_URL !== saved.url) {
    throw new Error(`The saved token is for ${saved.url}. To use another server, the creator runs: ${COURSE_COMMAND} token --server <url>`);
  }
  return checkServer(saved);
}
