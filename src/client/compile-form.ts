import type { CompileRequest } from '~/domain/compile';
import { arxivAbsUrl, arxivId } from '~/domain/arxiv';
import { scanPdf, summarize, type ScannedPdf } from './pdf-scan';
import { warningText } from './scan-warning';

const MAX_SOURCES = 3;
const ARXIV_LICENSE = 'arXiv.org license, see the abstract page';

interface Source {
  scan: ScannedPdf;
  bytes: ArrayBuffer;
  url: string | null;
  el: HTMLLIElement;
  title: HTMLInputElement;
  license: HTMLInputElement;
  status: HTMLElement;
}

interface Errors {
  errors?: { path: string; message: string }[];
}

// The Workers types merge an HTMLRewriter `Element` into the DOM one, so its `append` clashes and no element assigns to `ParentNode`.
type Scope = { querySelector<E extends Element>(selector: string): E | null };
const q = <T extends HTMLElement>(root: Scope, selector: string) => root.querySelector<T>(selector)!;

/** Wires the upload page: scan each PDF in the browser, upload the bytes, then start the compile. */
export function mountCompileForm(form: HTMLFormElement): void {
  const template = q<HTMLTemplateElement>(document, '#source-tpl');
  const list = q<HTMLUListElement>(form, '[data-sources]');
  const fileInput = q<HTMLInputElement>(form, '[data-file-input]');
  const arxivInput = q<HTMLInputElement>(form, '[data-arxiv-input]');
  const arxivAdd = q<HTMLButtonElement>(form, '[data-arxiv-add]');
  const adding = q(form, '[data-adding]');
  const addError = q(form, '[data-add-error]');
  const fields = q<HTMLFieldSetElement>(form, '[data-fields]');
  const start = q<HTMLButtonElement>(form, '[data-start]');
  const reason = q(form, '[data-reason]');
  const errors = q<HTMLUListElement>(form, '[data-errors]');
  const note = q<HTMLTextAreaElement>(form, '[name="prerequisitesNote"]');
  const noteCount = q(form, '[data-note-count]');
  const capped = form.dataset.remaining === '0';
  const sources: Source[] = [];
  let busy = false;

  const setError = (target: HTMLElement, message: string | null) => {
    target.textContent = message;
    target.hidden = message === null;
  };

  const refresh = () => {
    const full = sources.length >= MAX_SOURCES;
    fields.disabled = busy;
    fileInput.disabled = arxivInput.disabled = arxivAdd.disabled = busy || full;
    start.disabled = busy || capped || sources.length === 0;
    reason.hidden = !start.disabled || busy;
    if (!reason.hidden && !capped) reason.textContent = 'Add at least one PDF or arXiv paper to start.';
    noteCount.textContent = `${note.value.length} / ${note.maxLength}`;
  };

  const add = (scan: ScannedPdf, bytes: ArrayBuffer, url: string | null, license: string): void => {
    if (sources.some((s) => s.scan.sha256 === scan.sha256)) throw new Error(`${scan.title} is already in the list.`);
    const el = (template.content.cloneNode(true) as DocumentFragment).firstElementChild as HTMLLIElement;
    const source: Source = { scan, bytes, url, el, title: q(el, '[name="title"]'), license: q(el, '[name="license"]'), status: q(el, '[data-upload]') };
    source.title.value = scan.title.slice(0, source.title.maxLength);
    source.license.value = license;
    q(el, '[data-kind]').textContent = url ? 'arXiv' : 'PDF';
    q(el, '[data-pages]').textContent = `${scan.pageCount} ${scan.pageCount === 1 ? 'page' : 'pages'}`;
    const warnings = q<HTMLUListElement>(el, '[data-warnings]');
    for (const { flag, pages } of summarize(scan)) {
      const li = document.createElement('li');
      li.dataset.flag = flag;
      li.textContent = warningText(flag, pages);
      warnings.appendChild(li);
    }
    warnings.hidden = warnings.children.length === 0;
    q(el, '[data-remove]').addEventListener('click', () => {
      sources.splice(sources.indexOf(source), 1);
      el.remove();
      refresh();
    });
    sources.push(source);
    list.appendChild(el);
  };

  const scanAndAdd = async (read: () => Promise<{ bytes: ArrayBuffer; fallback: string; url: string | null; license: string }>, label: string) => {
    busy = true;
    setError(addError, null);
    adding.textContent = `Reading ${label}…`;
    adding.hidden = false;
    refresh();
    try {
      const { bytes, fallback, url, license } = await read();
      add(await scanPdf(bytes, fallback), bytes, url, license);
    } catch (e) {
      setError(addError, `${label}: ${(e as Error).message}`);
    } finally {
      busy = false;
      adding.hidden = true;
      refresh();
    }
  };

  fileInput.addEventListener('change', async () => {
    const files = [...(fileInput.files ?? [])].slice(0, MAX_SOURCES - sources.length);
    for (const file of files) {
      await scanAndAdd(async () => ({ bytes: await file.arrayBuffer(), fallback: file.name.replace(/\.pdf$/i, ''), url: null, license: 'Not stated' }), file.name);
    }
    fileInput.value = '';
  });

  const addArxiv = async () => {
    const id = arxivId(arxivInput.value);
    if (!id) return setError(addError, 'That is not an arXiv id or link. Use 2401.01234v2 or hep-th/9901001.');
    await scanAndAdd(async () => {
      const res = await fetch(`/api/create/arxiv/${id}`);
      if (!res.ok) throw new Error(await res.text());
      return { bytes: await res.arrayBuffer(), fallback: id, url: arxivAbsUrl(id), license: ARXIV_LICENSE };
    }, `arXiv ${id}`);
    if (addError.hidden) arxivInput.value = '';
  };
  arxivAdd.addEventListener('click', addArxiv);
  arxivInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void addArxiv();
  });
  note.addEventListener('input', refresh);

  const showErrors = (messages: string[]) => {
    errors.replaceChildren(
      ...messages.map((m) => {
        const li = document.createElement('li');
        li.textContent = m;
        return li;
      }),
    );
    errors.hidden = messages.length === 0;
  };

  const failed = async (res: Response): Promise<string[]> => {
    const text = await res.text();
    try {
      const data = JSON.parse(text) as Errors & { remaining?: number };
      if (res.status === 429) return ["You have used all of today's compiles. The count resets at 00:00 UTC."];
      if (data.errors?.length) return data.errors.map((e) => (e.path ? `${e.path}: ${e.message}` : e.message));
    } catch {
      // A plain-text reply from a guard, which is already a sentence.
    }
    return [text || `The server answered HTTP ${res.status}.`];
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || capped || sources.length === 0) return;
    // A disabled fieldset drops its controls from FormData, so read the choice before the form locks.
    const chosen = new FormData(form).get('background') as CompileRequest['background'];
    busy = true;
    showErrors([]);
    refresh();
    const finish = (messages: string[]) => {
      showErrors(messages);
      busy = false;
      refresh();
    };
    for (const s of sources) {
      s.status.textContent = 'Uploading…';
      let res: Response;
      try {
        res = await fetch(`/api/create/uploads/${s.scan.sha256}`, { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body: s.bytes });
      } catch {
        s.status.textContent = 'Upload failed.';
        return finish(['The upload did not reach Slopsera. Check your connection and try again.']);
      }
      if (!res.ok) {
        const [message] = await failed(res);
        s.status.textContent = `Upload failed: ${message}`;
        return finish([`${s.scan.title}: ${message}`]);
      }
      s.status.textContent = 'Uploaded';
    }
    const body: CompileRequest = {
      background: chosen,
      prerequisitesNote: note.value.trim() === '' ? null : note.value.trim(),
      sources: sources.map((s) => ({ sha256: s.scan.sha256, title: s.title.value, url: s.url, license: s.license.value, pages: s.scan.pages })),
    };
    const res = await fetch('/api/create/compiles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (!res) return finish(['The request did not reach Slopsera. Check your connection and try again.']);
    if (res.status === 201) {
      const { status } = (await res.json()) as { status: string };
      location.assign(status);
      return;
    }
    finish(await failed(res));
  });

  refresh();
}
