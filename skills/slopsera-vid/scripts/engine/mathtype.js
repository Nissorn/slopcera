// LaTeX-lite math typesetter for Canvas 2D (pure layout + draw, zero DOM).
// Syntax: V_{term}(t), R_0, x^2, \frac{a}{b}, \int_{t}^{t+N_p}, \hat{x}, \text{if}, \tau \Delta \cdot \approx ...
// parseMath() is pure JS, so Node can check an equation before it is drawn. Anything the layout would
// draw differently from TeX must be a parse error.
import { probeGroup } from './probe.js';

export const MATH_FAMILY = '"STIX Two Text", "STIX Two Math", "Sarabun", serif';
export const MATH_BIG_FAMILY = '"STIX Two Math", "STIX Two Text", serif';
export const MATH_TEXT_FAMILY = '"Sarabun", "Thonburi", sans-serif';

export const SYMBOLS = {
  tau: 'τ', Delta: 'Δ', delta: 'δ', cdot: '·', times: '×', approx: '≈', to: '→', rightarrow: '→',
  leftarrow: '←', gets: '←', Rightarrow: '⇒', in: '∈', lambda: 'λ', partial: '∂', theta: 'θ',
  sigma: 'σ', alpha: 'α', beta: 'β', gamma: 'γ', mu: 'μ', eta: 'η', omega: 'ω', pi: 'π', phi: 'ϕ', varphi: 'φ',
  epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', iota: 'ι', kappa: 'κ', nu: 'ν', xi: 'ξ', rho: 'ρ', chi: 'χ', psi: 'ψ',
  upsilon: 'υ', vartheta: 'ϑ', Gamma: 'Γ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ',
  Omega: 'Ω', leq: '≤', geq: '≥', ll: '≪', gg: '≫', sim: '∼', simeq: '≃', subset: '⊂', subseteq: '⊆', cup: '∪',
  cap: '∩', forall: '∀', exists: '∃', mid: '∣', prod: '∏', dots: '…', ast: '∗', lvert: '|', rvert: '|', vert: '|',
  lVert: '‖', rVert: '‖', langle: '⟨', rangle: '⟩',
  le: '≤', ge: '≥', neq: '≠', pm: '±', infty: '∞', sum: '∑', nabla: '∇', ell: 'ℓ', cdots: '⋯',
  ldots: '…', mapsto: '↦', propto: '∝', equiv: '≡', circ: '∘', check: '✓', cross: '✗', parallel: '‖',
};
export const FUNCTIONS = new Set(['ln', 'log', 'exp', 'sin', 'cos', 'tan', 'max', 'min', 'lim', 'det']);
// Drawn at their normal size, so a tall body gets short delimiters, which still group the same terms.
const SIZED_DELIMITERS = { left: { '(': 'open', '[': 'open', '|': 'open' }, right: { ')': 'close', ']': 'close', '|': 'close' } };
const LITERAL_ESCAPES = new Set(['{', '}', '%', '_', '#', '$', '&']);

const BIN = new Set(['+', '−', '×', '·', '±', '∘', '∪', '∩', '∗']);
const REL = new Set(['=', '≈', '→', '←', '⇒', '∈', '≤', '≥', '≠', '∝', '≡', '↦', '<', '>', '≪', '≫', '∼', '≃', '⊂', '⊆', '∣']);
const OPEN = new Set(['(', '[', '{', '⟨']);
const CLOSE = new Set([')', ']', '}', '⟩']);
const PUNCT = new Set([',', ';', ':']);
const GREEK = /[α-ωΑ-Ωϑϕϵ]/;

function classOf(ch) {
  if (BIN.has(ch)) return 'bin';
  if (REL.has(ch)) return 'rel';
  if (OPEN.has(ch)) return 'open';
  if (CLOSE.has(ch)) return 'close';
  if (PUNCT.has(ch)) return 'punct';
  return 'ord';
}

// ── Parser ────────────────────────────────────────────────────────────────
export function parseMath(src) {
  const s = String(src ?? '');
  let i = 0;
  const errors = [];

  const readCommand = () => {
    i++;
    if (i >= s.length) { errors.push('dangling "\\"'); return ''; }
    if (!/[A-Za-z]/.test(s[i])) return s[i++];
    let name = '';
    while (i < s.length && /[A-Za-z]/.test(s[i])) name += s[i++];
    return name;
  };

  const readRawBraced = () => {
    while (s[i] === ' ') i++;
    if (s[i] !== '{') { errors.push('\\text needs {…}'); return ''; }
    i++;
    let depth = 1; let out = '';
    while (i < s.length) {
      const c = s[i++];
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        if (/[\\${}_^]/.test(out)) errors.push('\\text holds markup that would be drawn literally');
        return out;
      }
      out += c;
    }
    errors.push('unclosed \\text{');
    return out;
  };

  const parseArg = () => {
    while (/\s/.test(s[i] ?? '')) i++;
    if (s[i] === '{') { i++; return parseList('}'); }
    // TeX takes one token as an unbraced argument: x^ab is x^{a}b and \frac12 is \frac{1}{2}.
    if (/[A-Za-z0-9]/.test(s[i] ?? '')) {
      const ch = s[i++];
      return [{ t: 'sym', ch, cls: 'ord', italic: /[A-Za-z]/.test(ch) }];
    }
    const a = parseAtom();
    if (a?.side) errors.push(`\\${a.side} cannot be an argument without braces`);
    return a ? [a] : [];
  };

  function parseAtom() {
    const c = s[i];
    if (c === undefined) return null;
    if (/\s/.test(c)) { i++; return null; }
    if (c === '~') { i++; return { t: 'space', em: 0.25 }; }
    if (c === '&' || c === '%' || c === '#' || c === '$') { errors.push(`"${c}" is not supported`); i++; return null; }
    if (c === '{') { i++; return { t: 'group', body: parseList('}') }; }
    if (c === '}') { errors.push('unexpected "}"'); i++; return null; }
    if (c === '\\') {
      const name = readCommand();
      if (name === 'frac' || name === 'tfrac' || name === 'dfrac') return { t: 'frac', num: parseArg(), den: parseArg() };
      if (FUNCTIONS.has(name)) return { t: 'fn', name };
      if (name === '|') return { t: 'sym', ch: '‖', cls: 'ord', italic: false };
      if (name === 'left' || name === 'right') {
        while (/\s/.test(s[i] ?? '')) i++;
        const ch = s[i] ?? '';
        const cls = SIZED_DELIMITERS[name][ch];
        if (!cls) {
          errors.push(`\\${name} is supported before ( ) [ ] | only`);
          return null;
        }
        i++;
        return { t: 'sym', ch, cls, italic: false, side: name };
      }
      if (name === 'hat' || name === 'bar') return { t: name, body: parseArg() };
      if (name === 'text' || name === 'mathrm') return { t: 'text', s: readRawBraced() };
      if (name === 'int') return { t: 'int' };
      if (name === 'quad') return { t: 'space', em: 1 };
      if (name === 'qquad') return { t: 'space', em: 2 };
      if (name === ',') return { t: 'space', em: 0.17 };
      if (name === ';') return { t: 'space', em: 0.28 };
      if (name === ' ') return { t: 'space', em: 0.25 };
      if (name === '!') return { t: 'space', em: -0.12 };
      if (name === 'sum') return { t: 'sym', ch: '∑', cls: 'op', italic: false };
      if (LITERAL_ESCAPES.has(name)) return { t: 'sym', ch: name, cls: classOf(name), italic: false };
      if (SYMBOLS[name]) {
        const ch = SYMBOLS[name];
        return { t: 'sym', ch, cls: classOf(ch), italic: GREEK.test(ch) && ch === ch.toLowerCase() };
      }
      errors.push(`unknown command \\${name}`);
      return { t: 'sym', ch: `\\${name}`, cls: 'ord', italic: false };
    }
    if (c === '∫') { i++; return { t: 'int' }; }
    if (/[A-Za-z]/.test(c)) {
      let w = '';
      while (i < s.length && /[A-Za-z]/.test(s[i])) w += s[i++];
      return { t: 'sym', ch: w, cls: 'ord', italic: true };
    }
    if (/[0-9.]/.test(c)) {
      let w = '';
      while (i < s.length && /[0-9.]/.test(s[i])) w += s[i++];
      return { t: 'sym', ch: w, cls: 'ord', italic: false };
    }
    if (/[\u0E00-\u0E7F]/.test(c)) {
      let w = '';
      while (i < s.length && /[\u0E00-\u0E7F]/.test(s[i])) w += s[i++];
      return { t: 'text', s: w };
    }
    i++;
    let ch = c;
    if (ch === '-') ch = '−';
    else if (ch === '*') ch = '∗';
    if (GREEK.test(ch)) return { t: 'sym', ch, cls: 'ord', italic: ch === ch.toLowerCase() };
    return { t: 'sym', ch, cls: classOf(ch), italic: false };
  }

  function parseList(endCh) {
    const list = [];
    let unclosed = 0;
    const done = () => {
      if (unclosed > 0) errors.push('\\left without \\right');
      return list;
    };
    while (i < s.length) {
      if (endCh && s[i] === endCh) { i++; return done(); }
      if (s[i] === '_' || s[i] === '^') {
        // Script with no base: attach to empty group
        list.push({ t: 'group', body: [] });
      } else {
        const a = parseAtom();
        if (!a) continue;
        if (a.side === 'left') unclosed++;
        else if (a.side === 'right' && unclosed-- === 0) errors.push('\\right without \\left');
        list.push(a);
      }
      while (/^\s*[_^]/.test(s.slice(i))) {
        while (/\s/.test(s[i])) i++;
        const kind = s[i++];
        const base = list.pop();
        const node = base.t === 'scripts' ? base : { t: 'scripts', base, sub: null, sup: null };
        if (kind === '_') { if (node.sub) errors.push('double subscript'); node.sub = parseArg(); }
        else { if (node.sup) errors.push('double superscript'); node.sup = parseArg(); }
        list.push(node);
      }
    }
    if (endCh) errors.push(`missing "${endCh}"`);
    return done();
  }

  const ast = parseList(null);
  return { ast, errors };
}

// ── Layout ────────────────────────────────────────────────────────────────
function fontStr(st, { italic = false, family = st.family, scale = 1 } = {}) {
  return `${italic ? 'italic ' : ''}${st.weight} ${Math.max(6, st.size * scale).toFixed(2)}px ${family}`;
}

function measureGlyph(ctx, text, font, size) {
  ctx.font = font;
  const m = ctx.measureText(text);
  return {
    w: m.width,
    asc: Math.max(size * 0.5, m.actualBoundingBoxAscent || size * 0.7),
    desc: Math.max(size * 0.02, m.actualBoundingBoxDescent || size * 0.2),
  };
}

function atomClass(node) {
  if (node.t === 'sym') return node.cls === 'op' ? 'ord' : node.cls;
  if (node.t === 'scripts') return atomClass(node.base);
  if (node.t === 'space') return 'space';
  if (node.t === 'fn') return 'fn';
  return 'ord';
}

function layoutList(ctx, list, st) {
  const items = [];
  let x = 0; let asc = st.size * 0.62; let desc = st.size * 0.18;
  let prevCls = null;
  list.forEach((node, idx) => {
    let cls = atomClass(node);
    // Unary minus/plus at start or after rel/open: no binary spacing
    if (cls === 'bin' && (prevCls === null || prevCls === 'rel' || prevCls === 'open' || prevCls === 'bin' || prevCls === 'punct' || prevCls === 'fn')) cls = 'ord';
    const scriptLevel = st.level > 0;
    if (prevCls !== null && cls !== 'space' && prevCls !== 'space') {
      if (cls === 'bin' || prevCls === 'bin') {
        const ch = node.t === 'sym' ? node.ch : (list[idx - 1]?.ch || '');
        const tight = ch === '·' || ch === '×';
        x += scriptLevel ? st.size * 0.08 : st.size * (tight ? 0.14 : 0.22);
      } else if (cls === 'rel' || prevCls === 'rel') {
        x += scriptLevel ? st.size * 0.1 : st.size * 0.28;
      } else if (prevCls === 'punct' || (prevCls === 'fn' && cls !== 'open') || (cls === 'fn' && prevCls !== 'open')) {
        x += st.size * 0.17;
      }
    }
    const box = layoutNode(ctx, node, st);
    box.items.forEach((it) => items.push(shift(it, x, 0)));
    x += box.w;
    asc = Math.max(asc, box.asc);
    desc = Math.max(desc, box.desc);
    prevCls = cls;
  });
  return { w: x, asc, desc, items };
}

function shift(it, dx, dy) {
  if (it.k === 'p') return { ...it, pts: it.pts.map(([px, py]) => [px + dx, py + dy]) };
  return { ...it, x: it.x + dx, y: it.y + dy };
}

function layoutNode(ctx, node, st) {
  const size = st.size;
  switch (node.t) {
    case 'sym': {
      const font = fontStr(st, { italic: node.italic });
      const g = measureGlyph(ctx, node.ch, font, size);
      const corr = node.italic ? size * 0.05 : 0;
      return { w: g.w + corr, asc: g.asc, desc: g.desc, items: [{ k: 't', x: 0, y: 0, s: node.ch, f: font }] };
    }
    case 'text': {
      const font = fontStr(st, { family: st.textFamily });
      const g = measureGlyph(ctx, node.s, font, size);
      return { w: g.w, asc: g.asc, desc: g.desc, items: [{ k: 't', x: 0, y: 0, s: node.s, f: font }] };
    }
    case 'fn': {
      const font = fontStr(st);
      const g = measureGlyph(ctx, node.name, font, size);
      return { w: g.w, asc: g.asc, desc: g.desc, items: [{ k: 't', x: 0, y: 0, s: node.name, f: font }] };
    }
    case 'space':
      return { w: size * node.em, asc: 0, desc: 0, items: [] };
    case 'group':
      return layoutList(ctx, node.body, st);
    case 'hat':
    case 'bar': {
      const body = layoutList(ctx, node.body, st);
      const top = -(body.asc + size * 0.12);
      const items = body.items.slice();
      const cx = body.w / 2 + size * 0.04;
      if (node.t === 'hat') {
        const hw = Math.max(size * 0.22, Math.min(body.w * 0.42, size * 0.4));
        items.push({ k: 'p', pts: [[cx - hw, top], [cx, top - size * 0.16], [cx + hw, top]], lw: Math.max(1.2, size * 0.055) });
      } else {
        items.push({ k: 'r', x: size * 0.04, y: top - size * 0.06, w: body.w, h: Math.max(1.2, size * 0.05) });
      }
      return { w: body.w, asc: body.asc + size * 0.3, desc: body.desc, items };
    }
    case 'frac': {
      const sub = { ...st, size: size * (st.level === 0 ? 0.84 : 0.74), level: st.level + 1 };
      const num = layoutList(ctx, node.num, sub);
      const den = layoutList(ctx, node.den, sub);
      const axis = size * 0.27;
      const th = Math.max(1.5, size * 0.055);
      const gap = size * 0.13;
      const pad = size * 0.12;
      const w = Math.max(num.w, den.w) + pad * 2;
      const numY = -axis - th / 2 - gap - num.desc;
      const denY = -axis + th / 2 + gap + den.asc;
      const items = [];
      num.items.forEach((it) => items.push(shift(it, (w - num.w) / 2, numY)));
      den.items.forEach((it) => items.push(shift(it, (w - den.w) / 2, denY)));
      items.push({ k: 'r', x: size * 0.04, y: -axis - th / 2, w: w - size * 0.08, h: th });
      return { w: w + size * 0.06, asc: -numY + num.asc, desc: denY + den.desc, items };
    }
    case 'int': {
      const bigSize = size * 1.55;
      const font = `${st.weight} ${bigSize.toFixed(2)}px ${MATH_BIG_FAMILY}`;
      const g = measureGlyph(ctx, '∫', font, bigSize);
      const axis = size * 0.27;
      const dy = (g.asc - g.desc) / 2 - axis; // center glyph on math axis
      return { w: g.w + size * 0.06, asc: g.asc - dy, desc: g.desc + dy, items: [{ k: 't', x: 0, y: dy, s: '∫', f: font }], isInt: true };
    }
    case 'scripts': {
      const base = layoutNode(ctx, node.base, st);
      const sst = { ...st, size: size * (st.level === 0 ? 0.66 : 0.78), level: st.level + 1 };
      const sup = node.sup ? layoutList(ctx, node.sup, sst) : null;
      const sb = node.sub ? layoutList(ctx, node.sub, sst) : null;
      const items = base.items.slice();
      let supY = -Math.max(size * 0.4, base.asc - sst.size * 0.42);
      let subY = Math.max(size * 0.2, base.desc + sst.size * 0.08);
      if (base.isInt) {
        supY = -base.asc + (sup ? sup.asc * 0.9 : 0);
        subY = base.desc - (sb ? sb.desc : 0);
      }
      if (sup && sb) {
        const minGap = size * 0.16;
        const clash = (subY - sb.asc) - (supY + sup.desc);
        if (clash < minGap) {
          const fix = (minGap - clash) / 2;
          supY -= fix; subY += fix;
        }
      }
      const sx = base.w + size * 0.02;
      const subX = base.isInt ? sx - size * 0.18 : sx - (node.base.italic ? size * 0.06 : 0);
      if (sup) sup.items.forEach((it) => items.push(shift(it, sx, supY)));
      if (sb) sb.items.forEach((it) => items.push(shift(it, subX, subY)));
      const w = Math.max(base.w, sx + (sup ? sup.w : 0), subX + (sb ? sb.w : 0)) + size * 0.04;
      const asc = Math.max(base.asc, sup ? -supY + sup.asc : 0);
      const desc = Math.max(base.desc, sb ? subY + sb.desc : 0);
      return { w, asc, desc, items };
    }
    default:
      return { w: 0, asc: 0, desc: 0, items: [] };
  }
}

const CACHE = new Map();

export function mathBox(ctx, src, opts = {}) {
  const size = opts.size || 48;
  const family = opts.family || MATH_FAMILY;
  const textFamily = opts.textFamily || MATH_TEXT_FAMILY;
  const weight = opts.weight || 500;
  const key = `${size}|${weight}|${family}|${textFamily}|${src}`;
  let box = CACHE.get(key);
  if (!box) {
    ctx.save();
    // actualBoundingBox* metrics are relative to textBaseline: always measure on the alphabetic baseline.
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const { ast } = parseMath(src);
    box = layoutList(ctx, ast, { size, family, textFamily, weight, level: 0 });
    ctx.restore();
    if (CACHE.size > 4000) CACHE.clear();
    CACHE.set(key, box);
  }
  return box;
}

// Draws math with baseline at y. align: left | center | right. Returns { x, w, asc, desc } in local coords.
export function drawMath(ctx, src, x, y, opts = {}) {
  const box = mathBox(ctx, src, opts);
  const align = opts.align || 'left';
  const x0 = align === 'center' ? x - box.w / 2 : align === 'right' ? x - box.w : x;
  probeGroup('math', () => {
    ctx.save();
    if (opts.color) { ctx.fillStyle = opts.color; ctx.strokeStyle = opts.color; }
    else ctx.strokeStyle = ctx.fillStyle;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const it of box.items) {
      if (it.k === 't') {
        ctx.font = it.f;
        ctx.fillText(it.s, x0 + it.x, y + it.y);
      } else if (it.k === 'r') {
        ctx.fillRect(x0 + it.x, y + it.y, it.w, it.h);
      } else if (it.k === 'p') {
        ctx.lineWidth = it.lw;
        ctx.beginPath();
        it.pts.forEach(([px, py], j) => (j ? ctx.lineTo(x0 + px, y + py) : ctx.moveTo(x0 + px, y + py)));
        ctx.stroke();
      }
    }
    ctx.restore();
  });
  return { x: x0, w: box.w, asc: box.asc, desc: box.desc };
}
