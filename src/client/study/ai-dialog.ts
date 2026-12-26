import { clientSetups, setupPrompt, starterPrompt, type ClientSetup } from '~/agent/prompt';
import { bundleHref, mcpUrl } from './ai-core';
import { append, el } from './dom';

export interface AiDialogCourse {
  slug: string;
  title: string;
  origin: string;
}

const COPIED_MS = 1600;

/** Copies the text, and falls back to selecting `source` for a browser that blocks the clipboard (a plain-http page, say). */
async function copyText(text: string, source: HTMLElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (source instanceof HTMLInputElement || source instanceof HTMLTextAreaElement) source.select();
    else window.getSelection()?.selectAllChildren(source);
    return document.execCommand('copy');
  }
}

function copyButton(label: string, text: () => string, source: HTMLElement, primary = false): HTMLButtonElement {
  const button = el('button', { class: primary ? 'btn primary' : 'btn sm', type: 'button' }, label);
  button.addEventListener('click', async () => {
    const ok = await copyText(text(), source);
    button.textContent = ok ? 'Copied' : 'Press Ctrl+C';
    setTimeout(() => (button.textContent = label), COPIED_MS);
  });
  return button;
}

function section(title: string, ...children: (Node | string | null)[]): HTMLElement {
  return el('section', { class: 'ai-sec' }, el('h3', {}, title), ...children);
}

function clientBlock(setup: ClientSetup): HTMLElement {
  const snippet = el('pre', { class: 'ai-snippet' }, setup.snippet);
  return el(
    'details',
    { class: 'ai-client' },
    el('summary', {}, setup.client, setup.writes ? null : el('span', { class: 'pill', 'data-status': 'unverified' }, 'Read-only')),
    el('p', { class: 'study-hint' }, setup.steps),
    snippet,
    el('div', { class: 'study-actions' }, copyButton('Copy', () => setup.snippet, snippet)),
  );
}

function setupBlock(course: AiDialogCourse): { node: HTMLElement; copy: HTMLButtonElement } {
  const text = el('textarea', { class: 'ai-prompt', readonly: true, rows: '4', 'aria-label': 'Setup prompt to paste into your AI agent' });
  text.value = setupPrompt(course.origin, course);
  const copy = copyButton('Copy prompt', () => text.value, text, true);
  const node = section(
    'Set up with one prompt',
    el('p', { class: 'study-hint' }, 'Paste this into any AI agent. It sets itself up to answer questions about this course, and to write a new one if you want that. Writing needs a token that only you create.'),
    text,
    el('div', { class: 'study-actions' }, copy),
  );
  return { node, copy };
}

function promptBlock(course: AiDialogCourse): HTMLElement {
  const text = el('textarea', { class: 'ai-prompt', readonly: true, rows: '9', 'aria-label': 'Prompt to paste into your AI' });
  const via = (kind: 'bundle' | 'mcp') => starterPrompt(course, kind);
  const choices = [
    { kind: 'bundle' as const, label: 'I attach the bundle' },
    { kind: 'mcp' as const, label: 'I connect over MCP' },
  ].map(({ kind, label }) => ({ kind, button: el('button', { class: 'btn sm', type: 'button', 'aria-pressed': 'false' }, label) }));
  let current: 'bundle' | 'mcp' = 'bundle';
  const show = (kind: 'bundle' | 'mcp') => {
    current = kind;
    text.value = via(kind);
    for (const c of choices) c.button.setAttribute('aria-pressed', String(c.kind === kind));
  };
  for (const c of choices) c.button.addEventListener('click', () => show(c.kind));
  show('bundle');
  return section(
    'Ready-made prompt',
    el('p', { class: 'study-hint' }, 'Paste this as your first message so the AI answers from the course and cites it.'),
    el('div', { class: 'ai-toggle', role: 'group', 'aria-label': 'How your AI reads the course' }, ...choices.map((c) => c.button)),
    text,
    el('div', { class: 'study-actions' }, copyButton('Copy prompt', () => via(current), text)),
  );
}

export function openAiDialog(course: AiDialogCourse): void {
  const url = mcpUrl(course.origin);
  const urlField = el('input', { class: 'ai-url', type: 'text', readonly: true, value: url, 'aria-label': 'MCP URL' });
  const close = el('button', { class: 'btn sm', type: 'button', 'aria-label': 'Close' }, '×');
  const setup = setupBlock(course);
  const download = el('a', { class: 'btn', href: bundleHref(course.slug), download: '' }, 'Download bundle');

  const body = el(
    'div',
    { class: 'ai-body' },
    el(
      'header',
      { class: 'ai-head' },
      el('div', {}, el('h2', {}, 'Use with my AI'), el('p', { class: 'study-hint' }, `Study “${course.title}” with Claude, ChatGPT, Cursor, or any agent. Citations and slop check status come along.`)),
      close,
    ),
    setup.node,
    el(
      'div',
      { class: 'ai-manual' },
      el('h3', { class: 'ai-group' }, 'Or set it up yourself'),
      section('Download the bundle', el('p', { class: 'study-hint' }, 'The whole course, its quiz answer key, and every cited source passage in one Markdown file. Attach it to a chat.'), el('div', { class: 'study-actions' }, download)),
      section(
        'Connect over MCP',
        el('p', { class: 'study-hint' }, 'Add this URL as a remote MCP server. Reading courses works without a token.'),
        el('div', { class: 'ai-copyrow' }, urlField, copyButton('Copy', () => url, urlField)),
        el('p', { class: 'study-hint' }, 'Recording progress, quiz answers, and notes needs a token. Create one on your ', el('a', { href: '/account#tokens' }, 'Account page'), '.'),
        ...clientSetups(url).map(clientBlock),
      ),
      promptBlock(course),
    ),
  );

  const dialog = el('dialog', { class: 'study-dialog ai-dialog', 'aria-label': 'Use with my AI' }, body);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  append(document.body, dialog);
  dialog.showModal();
  setup.copy.focus();
}
