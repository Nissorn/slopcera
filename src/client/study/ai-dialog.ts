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

function steps(...items: string[]): HTMLElement {
  return el('ol', { class: 'ai-steps' }, ...items.map((item) => el('li', {}, item)));
}

function fileBlock(course: AiDialogCourse): { node: HTMLElement; download: HTMLAnchorElement } {
  const download = el('a', { class: 'btn primary', href: bundleHref(course.slug), download: '' }, 'Download course file');
  const node = section(
    'Using a chat app (like ChatGPT)?',
    steps('Download the course file.', 'Attach it to a new chat.', 'Ask your questions.'),
    el('div', { class: 'study-actions' }, download),
  );
  return { node, download };
}

function agentBlock(course: AiDialogCourse): HTMLElement {
  // Not a textarea: the whole prompt must show at any width, so the person can read what they paste.
  const prompt = setupPrompt(course.origin, course);
  const text = el('div', { class: 'ai-prompt ai-setup-prompt' }, prompt);
  return section(
    'Using an AI agent? Copy this prompt and paste it.',
    steps('Copy the prompt.', 'Paste it into your agent.', 'Answer its questions. It asks before it installs anything.'),
    text,
    el('div', { class: 'study-actions' }, copyButton('Copy prompt', () => prompt, text, true)),
  );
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
  const file = fileBlock(course);

  const body = el(
    'div',
    { class: 'ai-body' },
    el(
      'header',
      { class: 'ai-head' },
      el('div', {}, el('h2', {}, 'Use with my AI'), el('p', { class: 'study-hint' }, `Take “${course.title}” to your own AI. It answers from the course and shows where each answer comes from.`)),
      close,
    ),
    file.node,
    agentBlock(course),
    el(
      'details',
      { class: 'ai-advanced' },
      el('summary', {}, 'Advanced: set it up yourself'),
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
  file.download.focus();
}
