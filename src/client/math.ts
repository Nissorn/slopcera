/**
 * Renders every [data-tex] in the document with KaTeX, in idle slices so first paint is the text
 * and the TeX source. KaTeX is a separate chunk that loads only when a page has math, including
 * math inside hidden quiz feedback and closed popovers.
 *
 * Free-plan rule: KaTeX never runs in the Worker.
 */
const SLICE = 50;

const idle = (fn: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(fn) : setTimeout(fn, 0));

export async function renderMath(root: ParentNode = document): Promise<void> {
  const nodes = [...root.querySelectorAll<HTMLElement>('[data-tex]:not([data-tex-done])')];
  if (nodes.length === 0) return;
  const [{ default: katex }] = await Promise.all([import('katex'), import('katex/dist/katex.min.css')]);
  const macros = JSON.parse(document.getElementById('tex-macros')?.textContent ?? '{}') as Record<string, string>;

  const render = (from: number) => {
    for (const node of nodes.slice(from, from + SLICE)) {
      katex.render(node.dataset.tex ?? '', node, {
        displayMode: 'texDisplay' in node.dataset,
        macros,
        throwOnError: false,
        output: 'htmlAndMathml',
      });
      node.dataset.texDone = '';
    }
    if (from + SLICE < nodes.length) idle(() => render(from + SLICE));
  };
  render(0);
}
