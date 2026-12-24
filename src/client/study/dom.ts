// The generated Workers runtime types (.cloudflare/types) declare Element `append` and `after` with the
// HTMLRewriter signatures, so browser code reaches the DOM versions through these casts.
export const append = (parent: Node, ...nodes: (Node | string)[]): void => (parent as unknown as ParentNode).append(...nodes);
export const after = (node: Node, ...nodes: (Node | string)[]): void => (node as unknown as ChildNode).after(...nodes);
export const asParent = (node: Node): ParentNode => node as unknown as ParentNode;

type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | boolean | null | undefined>;

/** Builds an element. Strings become text nodes, never markup, so user text cannot inject HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    node.setAttribute(name, value === true ? '' : value);
  }
  for (const child of children) if (child) append(node, child);
  return node;
}

export const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const signInHref = (): string => `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;

const ICONS = {
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18',
} as const;

export type IconName = keyof typeof ICONS;

const SVG_NS = 'http://www.w3.org/2000/svg';

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const attrs = { class: 'icon', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
  for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, value);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name]);
  append(svg, path);
  return svg;
}

export function signInNotice(what: string): HTMLParagraphElement {
  return el('p', { class: 'study-note', role: 'status' }, el('a', { href: signInHref() }, 'Sign in'), ` to ${what}.`);
}
