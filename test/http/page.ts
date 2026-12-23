import { app } from '../support';

export interface Found {
  attrs: Record<string, string | null>;
  text: string;
}

/** GET a path from the built Worker and return what a browser would receive. */
export async function page(path: string, init?: RequestInit): Promise<{ status: number; html: string }> {
  const res = await app(path, init);
  return { status: res.status, html: await res.text() };
}

/** Every element matching `selector`, with the listed attributes and its text content (descendants included). */
export async function scan(html: string, selector: string, attrs: readonly string[] = []): Promise<Found[]> {
  const found: Found[] = [];
  await new HTMLRewriter()
    .on(selector, {
      element(el) {
        found.push({ attrs: Object.fromEntries(attrs.map((a) => [a, el.getAttribute(a)])), text: '' });
      },
      text(t) {
        const last = found.at(-1);
        if (last) last.text += t.text;
      },
    })
    .transform(new Response(html))
    .text();
  return found.map((f) => ({ ...f, text: f.text.replace(/\s+/g, ' ').trim() }));
}

export async function attr(html: string, selector: string, name: string): Promise<(string | null)[]> {
  return (await scan(html, selector, [name])).map((f) => f.attrs[name] ?? null);
}
