// Five high-clarity technical / formula archetypes (dense lessons: equations, code, circuits, NN dataflow, derivations).
// Same contract as archetypes.js: fn(ctx, scene, localT, sceneDur, palette), pure function of time.
import {
  W, FONT, clamp01, lerp, seg, easeOutCubic, easeInOutCubic, springEase,
  toneColor, roundRectPath, drawRoundedCard, drawBadge, wrapText, drawGlowDot, drawIcon, isLightPalette, drawHighlighter,
} from './primitives.js';
import { drawMath, mathBox, fitMathSize, splitAtEquals } from './mathtype.js';
import { probeGroup, probeRect, probeObstacle } from './probe.js';

export const CODE_FONT = '"Menlo", "SFMono-Regular", monospace';
const INK_DARK = '#0F172A';

// ── Shared timing helpers ─────────────────────────────────────────────────
export function stepRels(scene, n, sceneDur) {
  const out = [];
  const span = Math.min(sceneDur * 0.6, Math.max(1, n) * 2.4);
  for (let i = 0; i < n; i++) {
    if (Array.isArray(scene.steps) && scene.steps.length > i) out.push(Math.max(0, scene.steps[i] - scene.s));
    else out.push(0.6 + (i / Math.max(1, n)) * span);
  }
  return out;
}

const reveal = (localT, rel) => clamp01(springEase(localT - rel, 150, 20));
const fadeIn = (localT, rel, d = 0.45) => easeOutCubic(seg(localT, rel, rel + d));

function activeIdx(localT, rels) {
  let k = -1;
  for (let i = 0; i < rels.length; i++) if (localT >= rels[i]) k = i;
  return k;
}

function withAlpha(hex, a) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function lightTint(hex) {
  // Opaque high-contrast pastel tint for active cards on clean-whiteboard (never lets shadow bleed through)
  const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#EFF6FF';
  const n = parseInt(m[1], 16);
  const r = Math.round(((n >> 16) & 255) * 0.09 + 255 * 0.91);
  const g = Math.round(((n >> 8) & 255) * 0.09 + 255 * 0.91);
  const b = Math.round((n & 255) * 0.09 + 255 * 0.91);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

// ── Thai-safe text blocks (font-box line height, shrink-to-fit, ellipsis guard) ──
const METRIC_PROBE = 'ฟ้าปั่นญู่ฎฐ Ágjy';

export function layoutText(ctx, text, { maxW, size = 30, minSize = 20, maxLines = 2, weight = 600, family = FONT } = {}) {
  const str = String(text ?? '');
  let s = size;
  const prevBaseline = ctx.textBaseline;
  ctx.textBaseline = 'alphabetic'; // font-box metrics are baseline-relative
  for (;;) {
    ctx.font = `${weight} ${s}px ${family}`;
    const lines = wrapText(ctx, str, maxW);
    const fits = lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= maxW);
    if (fits || s <= minSize) {
      let out = lines.slice(0, maxLines);
      if (!fits) {
        // Hard guard: never draw past maxW (validator budgets should prevent reaching this).
        out = out.map((l, i) => {
          let x = l + (i === maxLines - 1 && lines.length > maxLines ? '…' : '');
          while (x.length > 1 && ctx.measureText(x).width > maxW) x = `${x.slice(0, -2)}…`;
          return x;
        });
      }
      const fm = ctx.measureText(METRIC_PROBE);
      const asc = fm.fontBoundingBoxAscent || s * 1.05;
      const desc = fm.fontBoundingBoxDescent || s * 0.3;
      const lineH = Math.ceil(asc + desc + s * 0.06);
      ctx.textBaseline = prevBaseline;
      return {
        lines: out, size: s, font: ctx.font, asc, desc, lineH,
        h: lineH * out.length,
        w: out.length ? Math.max(...out.map((l) => ctx.measureText(l).width)) : 0,
        truncated: !fits,
      };
    }
    s -= 2;
  }
}

export function drawTextBlock(ctx, lay, x, yTop, color, align = 'left') {
  ctx.save();
  ctx.font = lay.font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  lay.lines.forEach((l, i) => ctx.fillText(l, x, yTop + lay.asc + i * lay.lineH));
  ctx.restore();
}

// Largest math size fitting both width and height (dense legend rows, fractions).
function fitMathBox(ctx, src, maxW, maxH, size, minSize = 18) {
  let s = size;
  for (;;) {
    const b = mathBox(ctx, src, { size: s });
    if ((b.w <= maxW && b.asc + b.desc <= maxH) || s <= minSize) return { size: s, box: b };
    s -= 2;
  }
}

function textMid(ctx, text, x, cy, color, opts = {}) {
  const lay = layoutText(ctx, text, opts);
  drawTextBlock(ctx, lay, x, cy - lay.h / 2, color, opts.align || 'left');
  return lay;
}

function chipW(ctx, text, font, padX) {
  ctx.font = font;
  return ctx.measureText(text).width + padX * 2;
}

function drawChip(ctx, x, cy, text, { bg, fg = INK_DARK, font = `700 24px ${FONT}`, padX = 18, h = 44, align = 'left', stroke = null } = {}) {
  ctx.save();
  ctx.font = font;
  const w = ctx.measureText(text).width + padX * 2;
  const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  ctx.fillStyle = bg;
  roundRectPath(ctx, x0, cy - h / 2, w, h, h / 2);
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
  probeRect(ctx, x0, cy - h / 2, w, h, 'chip');
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x0 + w / 2, cy + 1);
  ctx.restore();
  return { x: x0, w };
}

function arrowHead(ctx, x, y, ang, size, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, -size * 0.55);
  ctx.lineTo(-size, size * 0.55);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// Compact left-aligned header for dense scenes (frees ~90 px of vertical space vs drawHeader).
function drawTechHeader(ctx, scene, palette, localT) {
  const p = easeOutCubic(seg(localT, 0, 0.5));
  ctx.save();
  ctx.globalAlpha *= p;
  ctx.fillStyle = palette.primary;
  roundRectPath(ctx, 72, 64, 8, 60, 4);
  ctx.fill();
  let subW = 0;
  if (scene.sub) {
    const sl = layoutText(ctx, scene.sub, { maxW: 640, size: 28, minSize: 22, maxLines: 1, weight: 500 });
    subW = sl.w;
    drawTextBlock(ctx, sl, 1848, 94 - sl.h / 2, palette.muted, 'right');
  }
  const tl = layoutText(ctx, scene.title || '', {
    maxW: 1848 - 100 - (subW ? subW + 56 : 0), size: 46, minSize: 32, maxLines: 1, weight: 700,
  });
  drawTextBlock(ctx, tl, 100, 94 - tl.h / 2, palette.ink);
  ctx.restore();
}

function drawPanel(ctx, x, y, w, h, palette, stroke) {
  drawRoundedCard(ctx, x, y, w, h, 22, palette.card, stroke || palette.cardBorder, 2.5);
}

// Equation as a row of terms. Strings are operators. Returns per-term boxes.
function normTerms(terms) {
  return (terms || []).map((t) => (typeof t === 'string' ? { m: t, op: true } : t));
}

function layoutEquation(ctx, terms, maxW, size, minSize) {
  const rows = [[]];
  terms.forEach((t, i) => (t.br ? rows.push([]) : rows[rows.length - 1].push(i)));
  let s = size;
  for (;;) {
    const gap = s * 0.3;
    const rowLay = rows.map((idxs) => {
      let x = 0; let asc = s * 0.7; let desc = s * 0.25;
      const items = idxs.map((i) => {
        const b = mathBox(ctx, terms[i].m, { size: s });
        const it = { i, x, w: b.w, asc: b.asc, desc: b.desc };
        x += b.w + gap;
        asc = Math.max(asc, b.asc);
        desc = Math.max(desc, b.desc);
        return it;
      });
      return { items, w: Math.max(0, x - gap), asc, desc };
    });
    const widest = Math.max(...rowLay.map((r) => r.w));
    if (widest <= maxW || s <= minSize) return { size: s, rows: rowLay, w: widest, h: rowLay.reduce((a, r) => a + r.asc + r.desc, 0) + (rowLay.length - 1) * s * 0.5 };
    s -= 2;
  }
}

function drawEquationRows(ctx, eq, terms, cx, top, styleFor) {
  const boxes = [];
  let y = top;
  eq.rows.forEach((row) => {
    const base = y + row.asc;
    const x0 = cx - row.w / 2;
    row.items.forEach((it) => {
      const st = styleFor(it.i);
      const bx = { i: it.i, x: x0 + it.x, y: base - it.asc, w: it.w, h: it.asc + it.desc, base };
      if (st.box) {
        ctx.save();
        ctx.globalAlpha *= st.box.alpha ?? 1;
        ctx.fillStyle = withAlpha(st.box.color, 0.16);
        roundRectPath(ctx, bx.x - 14, bx.y - 10, bx.w + 28, bx.h + 20, 14);
        ctx.fill();
        ctx.strokeStyle = st.box.color;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }
      if (st.underline) {
        ctx.save();
        ctx.globalAlpha *= st.underline.alpha ?? 1;
        ctx.fillStyle = st.underline.color;
        roundRectPath(ctx, bx.x, base + row.desc + 8, bx.w, 5, 2.5);
        ctx.fill();
        ctx.restore();
      }
      ctx.save();
      ctx.globalAlpha *= st.alpha ?? 1;
      drawMath(ctx, terms[it.i].m, bx.x, base, { size: eq.size, color: st.color });
      ctx.restore();
      boxes[it.i] = bx;
    });
    y += row.asc + row.desc + eq.size * 0.5;
  });
  return boxes;
}

// ── 11. equation_dissection ───────────────────────────────────────────────
function renderEquationDissection(ctx, scene, localT, sceneDur, palette, env = {}) {
  const BOT = Math.min(930, (env.subtitleSafeY || 1080) - 20);
  drawTechHeader(ctx, scene, palette, localT);
  const terms = normTerms(scene.terms);
  const explained = terms.map((t, i) => (t.meaning || t.py ? i : -1)).filter((i) => i >= 0);
  const nSteps = explained.length + (scene.takeaway ? 1 : 0);
  const rels = stepRels(scene, nSteps, sceneDur);
  const act = activeIdx(localT, rels.slice(0, explained.length));
  // "All done" only once the takeaway step fires; otherwise the last term keeps its focus box.
  const allDone = Boolean(scene.takeaway) && activeIdx(localT, rels) >= explained.length;

  // Board
  const eq = layoutEquation(ctx, terms, 1620, 84, 44);
  const boardY = 156;
  const boardH = Math.max(210, eq.h + 96);
  const bp = fadeIn(localT, 0.1, 0.5);
  ctx.save();
  ctx.globalAlpha *= bp;
  drawPanel(ctx, 72, boardY, 1776, boardH, palette);
  if (scene.note) {
    drawChip(ctx, 1824, boardY + 34, scene.note, { bg: withAlpha(palette.warn, 0.18), fg: palette.warn, font: `700 22px ${FONT}`, h: 40, align: 'right' });
  }
  const eqTop = boardY + (boardH - eq.h) / 2 + (scene.note ? 10 : 0);
  const stepOf = (i) => explained.indexOf(i);
  const boxes = drawEquationRows(ctx, eq, terms, W / 2, eqTop, (i) => {
    const k = stepOf(i);
    const t = terms[i];
    const col = t.op ? palette.muted : toneColor(palette, t.tone || 'primary');
    if (k < 0) return { color: t.op ? palette.muted : palette.ink, alpha: act >= 0 && !allDone ? 0.62 : 1 };
    if (k === act && !allDone) return { color: col, box: { color: col }, alpha: 1 };
    if (k <= act) return { color: col, underline: { color: col, alpha: 0.85 }, alpha: 1 };
    return { color: palette.ink, alpha: act >= 0 ? 0.5 : 0.92 };
  });
  ctx.restore();

  // Drop pin from active term to board edge
  if (act >= 0 && !allDone) {
    const bx = boxes[explained[act]];
    const col = toneColor(palette, terms[explained[act]].tone || 'primary');
    const pp = fadeIn(localT, rels[act], 0.35);
    if (bx) {
      ctx.save();
      ctx.globalAlpha *= pp;
      ctx.strokeStyle = col; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(bx.x + bx.w / 2, bx.y + bx.h + 14); ctx.lineTo(bx.x + bx.w / 2, boardY + boardH + 20); ctx.stroke();
      arrowHead(ctx, bx.x + bx.w / 2, boardY + boardH + 26, Math.PI / 2, 14, col);
      ctx.restore();
    }
  }

  // Legend table
  const n = explained.length;
  if (!n) return;
  const tableTop = boardY + boardH + 46;
  const takeY = Math.min(906, BOT - 24);
  const tableBot = scene.takeaway ? Math.min(868, takeY - 38) : Math.min(922, BOT - 8);
  ctx.save();
  ctx.globalAlpha *= bp;
  ctx.font = `600 20px ${FONT}`;
  ctx.fillStyle = palette.muted;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const cols = scene.columns || ['สัญลักษณ์', 'ความหมาย', 'Python', 'หน่วย'];
  const has = [true, explained.some((i) => terms[i].meaning), explained.some((i) => terms[i].py), explained.some((i) => terms[i].unit)];
  [[104, cols[0]], [420, cols[1]], [1214, cols[2]], [1680, cols[3]]].forEach(([x, s], c) => { if (has[c]) ctx.fillText(s, x, tableTop + 18); });
  ctx.restore();
  const rowsTop = tableTop + 34;
  const gap = 10;
  const rowH = Math.min(112, (tableBot - rowsTop - gap * (n - 1)) / n);
  explained.forEach((ti, k) => {
    const p = reveal(localT, rels[k]);
    if (p <= 0.01) return;
    const t = terms[ti];
    const col = toneColor(palette, t.tone || 'primary');
    const y = rowsTop + k * (rowH + gap);
    const isAct = k === act && !allDone;
    ctx.save();
    ctx.globalAlpha *= p;
    ctx.translate((1 - p) * -40, 0);
    const light = isLightPalette(palette);
    drawRoundedCard(ctx, 72, y, 1776, rowH, 16, isAct ? (light ? lightTint(col) : withAlpha(col, 0.12)) : palette.card, isAct ? col : palette.cardBorder, isAct ? 3.5 : 2);
    ctx.fillStyle = col;
    roundRectPath(ctx, 72, y, 10, rowH, 5); ctx.fill();
    const { size: symSize, box: sb } = fitMathBox(ctx, t.sym || t.m, 290, rowH - 14, Math.min(46, rowH * 0.46), 20);
    if (isAct && light) {
      const hp = fadeIn(localT, rels[k], 0.4);
      drawHighlighter(ctx, 94, y + rowH / 2 - sb.asc - 6, Math.min(310, sb.w + 20), sb.asc + sb.desc + 12, hp, palette.activeBg || 'rgba(30, 64, 175, 0.10)');
    }
    drawMath(ctx, t.sym || t.m, 104, y + rowH / 2 + (sb.asc - sb.desc) / 2, { size: symSize, color: col });
    if (t.meaning) {
      textMid(ctx, t.meaning, 420, y + rowH / 2, palette.ink, { maxW: 760, size: Math.min(32, Math.round(rowH * 0.34)), minSize: 20, maxLines: rowH >= 84 ? 2 : 1, weight: 600 });
    }
    if (t.py) {
      const f = `600 ${Math.min(26, Math.round(rowH * 0.26))}px ${CODE_FONT}`;
      const cw = Math.min(440, chipW(ctx, t.py, f, 16));
      ctx.save();
      ctx.font = f;
      ctx.fillStyle = light ? '#F1F5F9' : 'rgba(0,0,0,0.28)';
      roundRectPath(ctx, 1206, y + rowH / 2 - 22, cw, 44, 10); ctx.fill();
      if (light) { ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 1.5; ctx.stroke(); }
      probeRect(ctx, 1206, y + rowH / 2 - 22, cw, 44, 'py');
      ctx.fillStyle = light ? '#0F172A' : palette.secondary;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(t.py, 1222, y + rowH / 2 + 1);
      ctx.restore();
    }
    if (t.unit) {
      textMid(ctx, t.unit, 1680, y + rowH / 2, palette.warn, { maxW: 150, size: 26, minSize: 18, maxLines: 1, weight: 700 });
    }
    ctx.restore();
  });

  if (scene.takeaway) {
    const tp = fadeIn(localT, rels[nSteps - 1], 0.5);
    if (tp > 0.01) {
      ctx.save();
      ctx.globalAlpha *= tp;
      drawBadge(ctx, W / 2, takeY, scene.takeaway, palette.secondary, isLightPalette(palette) ? '#FFFFFF' : INK_DARK, 28, 36, 58);
      ctx.restore();
    }
  }
}

// ── 12. math_code_split ───────────────────────────────────────────────────
const PY_KEYWORDS = /^(def|return|import|from|for|in|with|as|if|else|elif|while|class|lambda|None|True|False|and|or|not|self)$/;

function tokenizePy(line) {
  const out = [];
  const re = /(#.*$)|("[^"]*"|'[^']*')|(\b\d+(?:\.\d+)?(?:e-?\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)|(\s+)|(.)/g;
  let m;
  while ((m = re.exec(line))) {
    if (m[1]) out.push(['comment', m[1]]);
    else if (m[2]) out.push(['string', m[2]]);
    else if (m[3]) out.push(['number', m[3]]);
    else if (m[4]) {
      const rest = line.slice(re.lastIndex);
      if (PY_KEYWORDS.test(m[4])) out.push(['kw', m[4]]);
      else if (/^\s*\(/.test(rest)) out.push(['fn', m[4]]);
      else out.push(['id', m[4]]);
    } else out.push(['op', m[5] || m[6]]);
  }
  return out;
}

function renderMathCodeSplit(ctx, scene, localT, sceneDur, palette, env = {}) {
  drawTechHeader(ctx, scene, palette, localT);
  const terms = normTerms(scene.terms);
  const code = (scene.code || []).map(String);
  const links = scene.links || [];
  const rels = stepRels(scene, links.length, sceneDur);
  const act = activeIdx(localT, rels);
  const bp = fadeIn(localT, 0.1, 0.5);
  const light = isLightPalette(palette);

  // Left math pane
  const LX = 72; const LW = 812; const TOP = 156; const BOT = Math.min(930, (env.subtitleSafeY || 1080) - 20);
  ctx.save();
  ctx.globalAlpha *= bp;
  drawPanel(ctx, LX, TOP, LW, BOT - TOP, palette);
  ctx.font = `700 20px ${FONT}`; ctx.fillStyle = palette.muted; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(scene.mathLabel || 'MATH', LX + 28, TOP + 40);
  const eq = layoutEquation(ctx, terms, LW - 72, 66, 34);
  const eqTop = TOP + 70;
  const linkedTerm = (i) => links.findIndex((l) => l.term === i);
  const boxes = drawEquationRows(ctx, eq, terms, LX + LW / 2, eqTop, (i) => {
    const k = linkedTerm(i);
    const col = toneColor(palette, links[k]?.tone || terms[i].tone || 'primary');
    if (k >= 0 && k === act) return { color: col, box: { color: col } };
    if (k >= 0 && k < act) return { color: col, underline: { color: col, alpha: 0.8 } };
    return { color: terms[i].op ? palette.muted : palette.ink, alpha: act >= 0 ? 0.72 : 1 };
  });
  ctx.restore();

  // Mapping rows (symbol -> variable)
  const mapTop = eqTop + eq.h + 54;
  const rowGap = 10;
  const rowH = Math.min(96, (BOT - 24 - mapTop - rowGap * Math.max(0, links.length - 1)) / Math.max(1, links.length));
  const rowCy = [];
  links.forEach((lk, k) => {
    const p = reveal(localT, rels[k]);
    const y = mapTop + k * (rowH + rowGap);
    rowCy[k] = y + rowH / 2;
    if (p <= 0.01) return;
    const t = terms[lk.term] || { m: '?' };
    const col = toneColor(palette, lk.tone || t.tone || 'primary');
    const isAct = k === act;
    ctx.save();
    ctx.globalAlpha *= p;
    drawRoundedCard(
      ctx, LX + 20, y, LW - 40, rowH, 14,
      light ? (isAct ? lightTint(col) : '#F8FAFC') : (isAct ? withAlpha(col, 0.14) : 'rgba(0,0,0,0.18)'),
      light ? (isAct ? col : palette.cardBorder) : (isAct ? col : 'rgba(255,255,255,0.08)'),
      isAct ? 3 : 1.5,
    );
    const sym = lk.sym || t.sym || t.m;
    const { size: ss, box: sb } = fitMathBox(ctx, sym, 200, rowH - 12, Math.min(38, rowH * 0.42), 18);
    drawMath(ctx, sym, LX + 44, y + rowH / 2 + (sb.asc - sb.desc) / 2, { size: ss, color: col });
    ctx.fillStyle = palette.muted; ctx.font = `700 26px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('→', LX + 262, y + rowH / 2);
    const vname = lk.var || (code[lk.line] || '').split('=')[0].trim().slice(0, 24);
    const vf = `600 ${Math.min(24, Math.round(rowH * 0.27))}px ${CODE_FONT}`;
    ctx.font = vf; ctx.fillStyle = palette.secondary; ctx.textAlign = 'left';
    const hasNote = Boolean(lk.note) && rowH >= 70;
    ctx.fillText(vname, LX + 296, y + rowH / 2 - (hasNote ? rowH * 0.2 : 0));
    if (hasNote) {
      const nl = layoutText(ctx, lk.note, { maxW: LW - 340, size: Math.min(22, Math.round(rowH * 0.25)), minSize: 18, maxLines: 1, weight: 500 });
      drawTextBlock(ctx, nl, LX + 296, y + rowH / 2 + 2, palette.muted);
    }
    ctx.restore();
  });

  // Right editor pane
  const RX = 924; const RW = 924;
  const inspH = 168;
  const edBot = BOT - inspH - 20;
  ctx.save();
  ctx.globalAlpha *= bp;
  drawRoundedCard(ctx, RX, TOP, RW, edBot - TOP, 18, light ? '#0F172A' : '#0B1220', light ? '#CBD5E1' : 'rgba(148,163,184,0.3)', 2);
  ctx.fillStyle = '#111A2E';
  roundRectPath(ctx, RX + 2, TOP + 2, RW - 4, 50, 16); ctx.fill();
  ['#FB7185', '#FBBF24', '#34D399'].forEach((c, i) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(RX + 30 + i * 24, TOP + 27, 7, 0, Math.PI * 2); ctx.fill(); });
  ctx.font = `600 22px ${CODE_FONT}`; ctx.fillStyle = '#CBD5E1'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(scene.file || 'model.py', RX + 112, TOP + 28);
  const gutter = 74;
  const codeTop = TOP + 70;
  const maxChars = Math.max(1, ...code.map((l) => l.length));
  let cs = 26;
  ctx.font = `500 ${cs}px ${CODE_FONT}`;
  const charW = ctx.measureText('M').width / cs;
  cs = Math.max(17, Math.min(26, Math.floor((RW - gutter - 40) / (maxChars * charW))));
  const lineH = Math.min(Math.round(cs * 1.6), Math.floor((edBot - codeTop - 16) / Math.max(1, code.length)));
  const activeLine = act >= 0 ? links[act].line : -1;
  const actCol = act >= 0 ? toneColor(palette, links[act].tone || terms[links[act].term]?.tone || 'primary') : palette.primary;
  const lineY = (j) => codeTop + j * lineH + lineH / 2;
  code.forEach((line, j) => {
    const y = lineY(j);
    const isAct = j === activeLine;
    const wasLinked = links.some((l, k) => k < act && l.line === j);
    if (isAct) {
      ctx.fillStyle = withAlpha(actCol, 0.16);
      ctx.fillRect(RX + 4, y - lineH / 2, RW - 8, lineH);
      ctx.fillStyle = actCol;
      ctx.fillRect(RX + 4, y - lineH / 2, 5, lineH);
    }
    ctx.font = `500 ${Math.round(cs * 0.85)}px ${CODE_FONT}`;
    ctx.fillStyle = isAct ? actCol : 'rgba(148,163,184,0.55)';
    ctx.textAlign = 'right';
    ctx.fillText(String(j + 1), RX + gutter - 18, y);
    ctx.textAlign = 'left';
    ctx.font = `500 ${cs}px ${CODE_FONT}`;
    const dim = act >= 0 && !isAct ? (wasLinked ? 0.82 : 0.5) : 1;
    let x = RX + gutter;
    probeGroup('code', () => {
      tokenizePy(line).forEach(([kind, tok]) => {
        const c = kind === 'comment' ? '#64748B' : kind === 'string' ? '#FCA5A5' : kind === 'number' ? palette.secondary
          : kind === 'kw' ? '#C4B5FD' : kind === 'fn' ? '#FCD34D' : kind === 'op' ? '#94A3B8' : '#E2E8F0';
        ctx.save();
        ctx.globalAlpha *= dim;
        ctx.fillStyle = c;
        if (tok.trim()) ctx.fillText(tok, x, y);
        ctx.restore();
        x += ctx.measureText(tok).width;
      });
    });
  });
  ctx.restore();

  // Connector from active mapping row to active code line (through the pane gutter)
  if (act >= 0 && activeLine >= 0 && rowCy[act]) {
    const pp = fadeIn(localT, rels[act], 0.4);
    const x1 = LX + LW - 22; const y1 = rowCy[act];
    const x2 = RX + 10; const y2 = lineY(activeLine);
    ctx.save();
    ctx.globalAlpha *= pp;
    ctx.strokeStyle = actCol; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.bezierCurveTo(x1 + 36, y1, x2 - 36, y2, x2, y2); ctx.stroke();
    ctx.fillStyle = actCol;
    ctx.beginPath(); ctx.arc(x1, y1, 7, 0, Math.PI * 2); ctx.fill();
    arrowHead(ctx, x2 + 2, y2, 0, 14, actCol);
    ctx.restore();
  }

  // Tensor inspector
  const iy = edBot + 20;
  ctx.save();
  ctx.globalAlpha *= bp;
  drawRoundedCard(ctx, RX, iy, RW, inspH, 18, light ? palette.card : '#0B1220', act >= 0 ? actCol : (light ? palette.cardBorder : 'rgba(148,163,184,0.3)'), 2.5);
  ctx.font = `700 20px ${FONT}`; ctx.fillStyle = palette.muted; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(scene.inspectorLabel || 'TENSOR INSPECTOR', RX + 26, iy + 36);
  if (act >= 0) {
    const lk = links[act];
    const vname = lk.var || (code[lk.line] || '').split('=')[0].trim().slice(0, 24);
    const ip = fadeIn(localT, rels[act], 0.4);
    ctx.globalAlpha *= ip;
    ctx.font = `700 28px ${CODE_FONT}`; ctx.fillStyle = light ? palette.primary : palette.secondary;
    ctx.fillText(vname, RX + 26, iy + 84);
    const nameW = ctx.measureText(vname).width;
    let cx = RX + 26 + nameW + 24;
    if (lk.shape) {
      const r = drawChip(ctx, cx, iy + 75, `shape ${lk.shape}`, { bg: withAlpha(palette.warn, 0.2), fg: palette.warn, font: `700 22px ${CODE_FONT}`, h: 40 });
      cx += r.w + 14;
    }
    if (lk.dtype) drawChip(ctx, cx, iy + 75, lk.dtype, { bg: light ? '#F1F5F9' : 'rgba(148,163,184,0.18)', fg: light ? '#334155' : '#CBD5E1', font: `600 20px ${CODE_FONT}`, h: 40 });
    if (lk.value) {
      const vl = layoutText(ctx, lk.value, { maxW: RW - 52, size: 26, minSize: 18, maxLines: 1, weight: 500, family: CODE_FONT });
      drawTextBlock(ctx, vl, RX + 26, iy + 104, light ? '#1E293B' : '#E2E8F0');
    }
  }
  ctx.restore();
}

// ── 13. circuit_signal_lab ────────────────────────────────────────────────
const DEFAULT_OCV = [[0, 3.0], [0.05, 3.3], [0.1, 3.45], [0.2, 3.58], [0.4, 3.7], [0.6, 3.85], [0.8, 4.0], [1, 4.2]];
const SIM_CACHE = new WeakMap();

function interp(table, x) {
  if (x <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (x <= table[i][0]) {
      const [x0, y0] = table[i - 1]; const [x1, y1] = table[i];
      return y0 + ((y1 - y0) * (x - x0)) / Math.max(1e-9, x1 - x0);
    }
  }
  return table[table.length - 1][1];
}

export function simulateEcm(cfg = {}) {
  const p = {
    r0: 0.05, r1: 0.015, c1: 700, r2: 0.025, c2: 4800, capAh: 3.0, soc0: 0.9, dt: 0.25,
    rc: 2, ocv: DEFAULT_OCV, ...cfg,
  };
  const profile = p.profile || [[0, 0], [10, 3], [90, 0]];
  const simSec = p.simSec || 180;
  const currentAt = (t) => {
    let I = profile[0][1];
    for (const [t0, i0] of profile) if (t >= t0) I = i0;
    return I;
  };
  const n = Math.ceil(simSec / p.dt) + 1;
  const out = { t: [], I: [], V: [], V1: [], V2: [], SoC: [], OCV: [], Q: [], dt: p.dt, simSec, p };
  let v1 = 0; let v2 = 0; let soc = p.soc0; let q = 0;
  for (let k = 0; k < n; k++) {
    const t = k * p.dt;
    const I = currentAt(t);
    const ocv = interp(p.ocv, soc);
    out.t.push(t); out.I.push(I); out.V1.push(v1); out.V2.push(p.rc >= 2 ? v2 : 0); out.SoC.push(soc); out.OCV.push(ocv); out.Q.push(q);
    out.V.push(ocv - I * p.r0 - (p.rc >= 1 ? v1 : 0) - (p.rc >= 2 ? v2 : 0));
    v1 += p.dt * (-v1 / (p.r1 * p.c1) + I / p.c1);
    v2 += p.dt * (-v2 / (p.r2 * p.c2) + I / p.c2);
    soc -= (I * p.dt) / (p.capAh * 3600);
    q += I * p.dt;
  }
  return out;
}

function sampleSim(sim, key, t) {
  const k = clamp01(t / sim.simSec) * (sim.t.length - 1);
  const a = Math.floor(k); const b = Math.min(sim.t.length - 1, a + 1);
  return lerp(sim[key][a], sim[key][b], k - a);
}

function drawResistor(ctx, x0, x1, y, color, lw = 4) {
  const n = 6; const amp = 13; const lead = (x1 - x0) * 0.18;
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + lead, y);
  const span = x1 - x0 - lead * 2;
  for (let i = 0; i < n; i++) ctx.lineTo(x0 + lead + ((i + 0.5) / n) * span, y + (i % 2 ? amp : -amp));
  ctx.lineTo(x1 - lead, y); ctx.lineTo(x1, y); ctx.stroke();
}

function drawCapacitor(ctx, x0, x1, y, color, fill, fillColor, lw = 4) {
  const cx = (x0 + x1) / 2; const gap = 9; const ph = 26;
  ctx.strokeStyle = color; ctx.lineWidth = lw;
  ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(cx - gap, y); ctx.moveTo(cx + gap, y); ctx.lineTo(x1, y); ctx.stroke();
  ctx.lineWidth = lw + 2;
  ctx.beginPath(); ctx.moveTo(cx - gap, y - ph); ctx.lineTo(cx - gap, y + ph); ctx.moveTo(cx + gap, y - ph); ctx.lineTo(cx + gap, y + ph); ctx.stroke();
  const f = clamp01(fill);
  if (f > 0.01) {
    ctx.fillStyle = fillColor;
    ctx.fillRect(cx - gap + 4, y + ph - 2 * ph * f, 2 * gap - 8, 2 * ph * f);
  }
}

function renderCircuitSignalLab(ctx, scene, localT, sceneDur, palette, env = {}) {
  drawTechHeader(ctx, scene, palette, localT);
  let sim = SIM_CACHE.get(scene);
  if (!sim) { sim = simulateEcm({ ...(scene.params || {}), profile: scene.profile, simSec: scene.simSec, rc: scene.circuit === '1rc' ? 1 : scene.circuit === 'r0' ? 0 : 2 }); SIM_CACHE.set(scene, sim); }
  const focus = scene.focus || [];
  const rels = stepRels(scene, focus.length, sceneDur);
  const act = activeIdx(localT, rels);

  // Sim cursor keyframes: each focus step lands exactly on its sim time `at`
  const keys = [[0.5, 0]];
  focus.forEach((f, i) => {
    const at = Math.max(keys[keys.length - 1][1], Math.min(sim.simSec, f.at ?? ((i + 1) / (focus.length + 1)) * sim.simSec));
    keys.push([Math.max(keys[keys.length - 1][0] + 0.05, rels[i]), at]);
  });
  keys.push([Math.max(keys[keys.length - 1][0] + 0.1, sceneDur - 0.8), sim.simSec]);
  let tSim = 0;
  if (localT >= keys[keys.length - 1][0]) tSim = sim.simSec;
  else for (let i = 1; i < keys.length; i++) {
    if (localT < keys[i][0]) { tSim = lerp(keys[i - 1][1], keys[i][1], easeInOutCubic(seg(localT, keys[i - 1][0], keys[i][0]))); break; }
  }

  const bp = fadeIn(localT, 0.1, 0.5);
  const rc = sim.p.rc;
  const partCol = {
    OCV: palette.secondary, R0: palette.warn, RC1: palette.primary, RC2: palette.danger, I: palette.warn, V: palette.ink, SoC: palette.secondary,
  };
  const actPart = act >= 0 ? focus[act].part : null;

  // ── Schematic panel
  const LX = 72; const LW = 812; const TOP = 156; const BOT = Math.min(930, (env.subtitleSafeY || 1080) - 20);
  ctx.save();
  ctx.globalAlpha *= bp;
  drawPanel(ctx, LX, TOP, LW, BOT - TOP, palette);
  const L = 140; const R = 780; const Ty = 300; const By = 560;
  const r0x = [210, 310];
  const rc1x = [355, 535];
  const rc2x = [575, 745];
  const wire = isLightPalette(palette) ? 'rgba(30,41,59,0.78)' : 'rgba(226,232,240,0.85)';
  probeObstacle(ctx, L + 50, Ty - 16, R - L - 100, 32, 'ecm-bus');
  ctx.lineCap = 'round';
  ctx.strokeStyle = wire; ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(L, Ty - 0); ctx.lineTo(r0x[0], Ty);
  ctx.moveTo(r0x[1], Ty); ctx.lineTo(rc1x[0], Ty);
  if (rc >= 1) { ctx.moveTo(rc1x[1], Ty); ctx.lineTo(rc >= 2 ? rc2x[0] : R, Ty); }
  else { ctx.moveTo(rc1x[0], Ty); ctx.lineTo(R, Ty); }
  if (rc >= 2) { ctx.moveTo(rc2x[1], Ty); ctx.lineTo(R, Ty); }
  ctx.moveTo(R, Ty); ctx.lineTo(R, By); ctx.lineTo(L, By); ctx.lineTo(L, Ty);
  ctx.stroke();

  const hl = (part, x, y, w, h) => {
    if (part !== actPart) return;
    const pp = fadeIn(localT, rels[act], 0.35);
    ctx.save();
    ctx.globalAlpha *= pp;
    ctx.strokeStyle = partCol[part] || palette.primary; ctx.lineWidth = 3; ctx.setLineDash([10, 7]);
    roundRectPath(ctx, x, y, w, h, 16); ctx.stroke();
    ctx.restore();
  };

  // OCV source
  const ocvY = (Ty + By) / 2;
  ctx.fillStyle = palette.card;
  ctx.beginPath(); ctx.arc(L, ocvY, 46, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = partCol.OCV; ctx.lineWidth = 5; ctx.stroke();
  ctx.fillStyle = partCol.OCV; ctx.font = `700 30px ${CODE_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  probeGroup('obstacle:ecm', () => {
    ctx.fillText('+', L, ocvY - 18); ctx.fillText('−', L, ocvY + 20);
    drawMath(ctx, '\\text{OCV}(SoC)', L + 64, ocvY + 10, { size: 30, color: partCol.OCV });
  });
  hl('OCV', L - 62, ocvY - 62, 290, 124);

  // R0
  drawResistor(ctx, r0x[0], r0x[1], Ty, partCol.R0);
  probeGroup('obstacle:ecm', () => {
    drawMath(ctx, 'R_0', (r0x[0] + r0x[1]) / 2, Ty - 34, { size: 34, color: partCol.R0, align: 'center' });
  });
  hl('R0', r0x[0] - 14, Ty - 82, r0x[1] - r0x[0] + 28, 116);

  const drawRC = (xs, k, col, vKey) => {
    const [x0, x1] = xs; const yU = Ty - 50; const yD = Ty + 50;
    ctx.strokeStyle = wire; ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x0, Ty); ctx.lineTo(x0 + 18, Ty); ctx.moveTo(x0 + 18, yU); ctx.lineTo(x0 + 18, yD);
    ctx.moveTo(x1 - 18, yU); ctx.lineTo(x1 - 18, yD); ctx.moveTo(x1 - 18, Ty); ctx.lineTo(x1, Ty);
    ctx.stroke();
    drawResistor(ctx, x0 + 18, x1 - 18, yU, col);
    const vmax = Math.max(1e-6, ...sim[vKey]);
    drawCapacitor(ctx, x0 + 18, x1 - 18, yD, col, sampleSim(sim, vKey, tSim) / vmax, withAlpha(col, 0.7));
    const tau = sim.p[`r${k}`] * sim.p[`c${k}`];
    probeGroup('obstacle:ecm', () => {
      drawMath(ctx, `R_${k} \\parallel C_${k}`, (x0 + x1) / 2, yU - 26, { size: 28, color: col, align: 'center' });
      drawMath(ctx, `\\tau_${k} = ${tau >= 100 ? Math.round(tau) : tau.toFixed(1)}\\,\\text{s}`, (x0 + x1) / 2, yD + 66, { size: 26, color: palette.muted, align: 'center' });
    });
    hl(`RC${k}`, x0 - 8, yU - 66, x1 - x0 + 16, yD - yU + 152);
  };
  if (rc >= 1) drawRC(rc1x, 1, partCol.RC1, 'V1');
  if (rc >= 2) drawRC(rc2x, 2, partCol.RC2, 'V2');

  // Terminal
  ctx.fillStyle = palette.ink;
  ctx.beginPath(); ctx.arc(R, Ty, 9, 0, Math.PI * 2); ctx.arc(R, By, 9, 0, Math.PI * 2); ctx.fill();
  probeGroup('obstacle:ecm', () => {
    drawMath(ctx, 'V_t', R + 18, ocvY + 12, { size: 34, color: palette.ink });
  });
  hl('V', R - 22, Ty - 24, 98, By - Ty + 48);

  // Current flow dots along loop (speed ∝ I)
  const loop = [[L, By], [L, Ty], [R, Ty], [R, By], [L, By]];
  const lens = []; let total = 0;
  for (let i = 1; i < loop.length; i++) { const d = Math.hypot(loop[i][0] - loop[i - 1][0], loop[i][1] - loop[i - 1][1]); lens.push(d); total += d; }
  const q = sampleSim(sim, 'Q', tSim);
  const I = sampleSim(sim, 'I', tSim);
  const spacing = 70;
  const off = ((q * 9) % spacing + spacing) % spacing;
  if (Math.abs(I) > 0.01) {
    for (let d = off; d < total; d += spacing) {
      let rem = d; let seg0 = 0;
      while (seg0 < lens.length && rem > lens[seg0]) { rem -= lens[seg0]; seg0++; }
      if (seg0 >= lens.length) break;
      const [ax, ay] = loop[seg0]; const [bx2, by2] = loop[seg0 + 1];
      const u = rem / lens[seg0];
      const px = lerp(ax, bx2, u); const py = lerp(ay, by2, u);
      if (py === Ty && ((px > r0x[0] && px < r0x[1]) || (rc >= 1 && px > rc1x[0] && px < rc1x[1]) || (rc >= 2 && px > rc2x[0] && px < rc2x[1]))) continue;
      ctx.fillStyle = palette.warn;
      ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fill();
    }
  }
  drawChip(ctx, (L + R) / 2, By + 2, `I = ${I.toFixed(1)} A`, { bg: palette.card, fg: palette.warn, font: `700 24px ${CODE_FONT}`, h: 42, align: 'center', stroke: withAlpha(palette.warn, 0.6) });

  // Live readouts
  const rows = [
    ['OCV', '\\text{OCV}', sampleSim(sim, 'OCV', tSim).toFixed(3), 'V'],
    ['R0', 'I \\cdot R_0', (I * sim.p.r0).toFixed(3), 'V'],
    ...(rc >= 1 ? [['RC1', 'V_1', sampleSim(sim, 'V1', tSim).toFixed(3), 'V']] : []),
    ...(rc >= 2 ? [['RC2', 'V_2', sampleSim(sim, 'V2', tSim).toFixed(3), 'V']] : []),
    ['V', 'V_t', sampleSim(sim, 'V', tSim).toFixed(3), 'V'],
    ['SoC', 'SoC', `${(sampleSim(sim, 'SoC', tSim) * 100).toFixed(2)}`, '%'],
  ];
  const ry0 = 656; const rh = Math.min(46, (BOT - 24 - ry0) / rows.length);
  rows.forEach(([part, sym, val, unit], i) => {
    const y = ry0 + i * rh + rh / 2;
    const isAct = part === actPart;
    if (isAct) { ctx.fillStyle = withAlpha(partCol[part] || palette.primary, 0.16); roundRectPath(ctx, LX + 24, y - rh / 2 + 1, LW - 48, rh - 2, 10); ctx.fill(); }
    const mb = mathBox(ctx, sym, { size: 27 });
    drawMath(ctx, sym, LX + 48, y + (mb.asc - mb.desc) / 2, { size: 27, color: partCol[part] || palette.ink });
    ctx.font = `700 28px ${CODE_FONT}`; ctx.fillStyle = palette.ink; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(`${val} ${unit}`, LX + LW - 48, y);
  });
  ctx.font = `600 20px ${FONT}`; ctx.fillStyle = palette.muted; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(`t = ${tSim.toFixed(1)} s`, LX + 28, ry0 - 14);
  if (scene.signNote) {
    const sl = layoutText(ctx, scene.signNote, { maxW: 470, size: 20, minSize: 16, maxLines: 1, weight: 600 });
    drawTextBlock(ctx, sl, LX + LW - 28, ry0 - 14 - sl.asc, palette.warn, 'right');
  }
  ctx.font = `700 20px ${FONT}`; ctx.fillStyle = palette.muted; ctx.textAlign = 'left';
  ctx.fillText(scene.schematicLabel || '2RC ECM', LX + 28, TOP + 40);
  ctx.restore();

  // ── Plots
  const plots = scene.plots || ['I', 'V', 'SoC'];
  const RX = 924; const RW = 924;
  const pgap = 16;
  const ph = (BOT - TOP - pgap * (plots.length - 1)) / plots.length;
  const plotMeta = {
    I: { key: 'I', sym: 'I(t)\\;[\\text{A}]', col: palette.warn, fmt: (v) => `${v.toFixed(1)} A` },
    V: { key: 'V', sym: 'V_t(t)\\;[\\text{V}]', col: palette.primary, fmt: (v) => `${v.toFixed(3)} V` },
    SoC: { key: 'SoC', sym: 'SoC(t)', col: palette.secondary, fmt: (v) => `${(v * 100).toFixed(2)}%` },
    V1: { key: 'V1', sym: 'V_1(t)', col: palette.primary, fmt: (v) => `${v.toFixed(3)} V` },
    V2: { key: 'V2', sym: 'V_2(t)', col: palette.danger, fmt: (v) => `${v.toFixed(3)} V` },
  };
  const slotCount = {};
  plots.forEach((pk, pi) => {
    const meta = plotMeta[pk] || plotMeta.V;
    const y0 = TOP + pi * (ph + pgap);
    ctx.save();
    ctx.globalAlpha *= bp;
    drawPanel(ctx, RX, y0, RW, ph, palette);
    drawMath(ctx, meta.sym, RX + 24, y0 + 42, { size: 26, color: meta.col });
    const ax0 = RX + 40; const ax1 = RX + RW - 30; const ay0 = y0 + 66; const ay1 = y0 + ph - 22;
    const arr = sim[meta.key];
    let lo = Math.min(...arr); let hi = Math.max(...arr);
    if (hi - lo < 1e-6) { hi += 0.5; lo -= 0.5; }
    const pad = (hi - lo) * 0.14; lo -= pad; hi += pad;
    const mx = (tt) => ax0 + (tt / sim.simSec) * (ax1 - ax0);
    const my = (v) => ay1 - ((v - lo) / (hi - lo)) * (ay1 - ay0);
    const lightSig = isLightPalette(palette);
    ctx.strokeStyle = lightSig ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.1)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ax0, ay1); ctx.lineTo(ax1, ay1); ctx.moveTo(ax0, ay0); ctx.lineTo(ax0, ay1); ctx.stroke();
    const stride = Math.max(1, Math.floor(arr.length / 600));
    const path = (upto) => {
      ctx.beginPath();
      for (let k = 0; k < arr.length; k += stride) {
        if (sim.t[k] > upto) { ctx.lineTo(mx(upto), my(sampleSim(sim, meta.key, upto))); break; }
        if (k === 0) ctx.moveTo(mx(sim.t[k]), my(arr[k])); else ctx.lineTo(mx(sim.t[k]), my(arr[k]));
      }
    };
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = withAlpha(meta.col, 0.22); ctx.lineWidth = 3; path(sim.simSec); ctx.stroke();
    ctx.strokeStyle = meta.col; ctx.lineWidth = 5; path(tSim); ctx.stroke();
    const cxp = mx(tSim);
    ctx.strokeStyle = lightSig ? 'rgba(15,23,42,0.35)' : 'rgba(255,255,255,0.4)'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
    ctx.beginPath(); ctx.moveTo(cxp, ay0); ctx.lineTo(cxp, ay1); ctx.stroke(); ctx.setLineDash([]);
    const cv = sampleSim(sim, meta.key, tSim);
    drawGlowDot(ctx, cxp, my(cv), 8, meta.col);
    drawChip(ctx, RX + RW - 24, y0 + 36, meta.fmt(cv), { bg: lightSig ? '#F1F5F9' : '#0B1220', fg: meta.col, stroke: lightSig ? '#CBD5E1' : null, font: `700 22px ${CODE_FONT}`, h: 38, padX: 14, align: 'right' });
    ctx.restore();

    // Annotations for revealed focus steps targeting this plot
    focus.forEach((f, i) => {
      const target = f.plot || (f.part === 'I' ? 'I' : f.part === 'SoC' ? 'SoC' : 'V');
      if (target !== pk || i > act || !f.label) return;
      const ap = fadeIn(localT, rels[i], 0.4);
      const at = Math.min(sim.simSec, f.at ?? 0);
      const v = sampleSim(sim, meta.key, at);
      const slot = (slotCount[pk] = (slotCount[pk] ?? -1) + 1);
      const col = partCol[f.part] || meta.col;
      const px = mx(at); const py = my(v);
      const chipY = slot % 2 === 0 ? ay1 - 24 : ay0 + 22;
      ctx.save();
      ctx.globalAlpha *= ap;
      ctx.strokeStyle = col; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(px, py, 11, 0, Math.PI * 2); ctx.stroke();
      const lay = layoutText(ctx, f.label, { maxW: 400, size: 22, minSize: 17, maxLines: 1, weight: 700 });
      const cw = lay.w + 28;
      const cx0 = Math.max(ax0 + 4, Math.min(ax1 - cw, px - cw / 2 + (slot >= 2 ? 0 : 0)));
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(Math.max(cx0 + 10, Math.min(cx0 + cw - 10, px)), chipY + (chipY > py ? -lay.h / 2 - 6 : lay.h / 2 + 6)); ctx.stroke();
      ctx.fillStyle = isLightPalette(palette) ? '#FFFFFF' : '#0B1220';
      roundRectPath(ctx, cx0, chipY - lay.h / 2 - 6, cw, lay.h + 12, 12); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
      probeRect(ctx, cx0, chipY - lay.h / 2 - 6, cw, lay.h + 12, 'note');
      drawTextBlock(ctx, lay, cx0 + 14, chipY - lay.h / 2, col);
      ctx.restore();
    });
  });
}

// ── 14. arch_dataflow ─────────────────────────────────────────────────────
function bezierPt(p0, p1, p2, p3, u) {
  const v = 1 - u;
  return [
    v * v * v * p0[0] + 3 * v * v * u * p1[0] + 3 * v * u * u * p2[0] + u * u * u * p3[0],
    v * v * v * p0[1] + 3 * v * v * u * p1[1] + 3 * v * u * u * p2[1] + u * u * u * p3[1],
  ];
}

function renderArchDataflow(ctx, scene, localT, sceneDur, palette, env = {}) {
  drawTechHeader(ctx, scene, palette, localT);
  const nodes = scene.nodes || [];
  const edges = scene.edges || [];
  const notes = scene.notes || [];
  const maxStep = Math.max(0, ...nodes.map((n) => n.step || 0), ...edges.map((e) => e.step || 0), notes.length - 1, scene.loop ? scene.loop.step || 0 : 0);
  const rels = stepRels(scene, maxStep + 1, sceneDur);
  const act = activeIdx(localT, rels);
  const relOf = (st) => rels[Math.min(rels.length - 1, st || 0)];

  const BOT = Math.min(930, (env.subtitleSafeY || 1080) - 20);
  const X0 = 90; const X1 = 1830; const Y0 = 168; const Y1 = notes.length ? Math.min(850, BOT - 80) : Math.min(920, BOT - 10);
  const cols = scene.grid?.cols || Math.ceil(Math.max(1, ...nodes.map((n) => (n.at?.[0] ?? 0) + 1)));
  const rowsN = scene.grid?.rows || Math.ceil(Math.max(1, ...nodes.map((n) => (n.at?.[1] ?? 0) + 1)));
  const cw = (X1 - X0) / cols; const rh = (Y1 - Y0) / rowsN;
  const geo = {};
  nodes.forEach((n) => {
    const cx = X0 + ((n.at?.[0] ?? 0) + 0.5) * cw;
    const cy = Y0 + ((n.at?.[1] ?? 0) + 0.5) * rh;
    let w; let h;
    if (n.kind === 'op') { w = 92; h = 92; }
    else if (n.kind === 'mlp') { w = Math.min(cw - 84, 320); h = Math.min(rh - 28, 250); }
    else if (n.kind === 'loss') { w = Math.min(cw - 28, 340); h = Math.min(rh - 28, n.m ? 130 : 96); }
    else if (n.kind === 'block') { w = Math.min(cw - 28, 320); h = Math.min(rh - 28, n.sub ? 132 : 100); }
    else {
      const lab = Math.max(n.m ? mathBox(ctx, n.m, { size: 30 }).w : 0, n.label ? chipW(ctx, n.label, `700 26px ${FONT}`, 0) : 0);
      w = Math.max(150, Math.min(cw - 70, lab + 56)); h = n.m && n.label ? 96 : n.sub ? 96 : 74;
    }
    geo[n.id] = { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy };
  });

  const nodeCol = (n) => toneColor(palette, n.tone || (n.kind === 'loss' ? 'warn' : n.kind === 'output' ? 'secondary' : 'primary'));

  // Edges (under nodes)
  edges.forEach((e, ei) => {
    const a = geo[e.from]; const b = geo[e.to];
    if (!a || !b) return;
    const ep = fadeIn(localT, relOf(e.step), 0.5);
    if (ep <= 0.01) return;
    const kind = e.kind || 'data';
    let p0; let p3; let p1; let p2;
    if (b.cx > a.cx + 20 && Math.abs(b.cy - a.cy) > rh * 0.5) {
      // diagonal hop: leave source side, enter target bottom/top (keeps target's left port free)
      const up = b.cy < a.cy;
      p0 = [a.x + a.w, a.cy]; p3 = [b.cx - b.w * 0.25, up ? b.y + b.h + 4 : b.y - 4];
      p1 = [p3[0], a.cy]; p2 = [p3[0], a.cy];
    } else if (b.cx > a.cx + 20) {
      p0 = [a.x + a.w, a.cy]; p3 = [b.x - 4, b.cy];
      const dx = (p3[0] - p0[0]) * 0.5;
      p1 = [p0[0] + dx, p0[1]]; p2 = [p3[0] - dx, p3[1]];
    } else if (b.cx < a.cx - 20) {
      const yL = Math.max(a.y + a.h, b.y + b.h) + 60;
      p0 = [a.cx, a.y + a.h]; p3 = [b.cx, b.y + b.h + 4];
      p1 = [a.cx, yL]; p2 = [b.cx, yL];
    } else {
      const down = b.cy > a.cy;
      p0 = [a.cx, down ? a.y + a.h : a.y]; p3 = [b.cx, down ? b.y - 4 : b.y + b.h + 4];
      const dy = (p3[1] - p0[1]) * 0.5;
      p1 = [p0[0], p0[1] + dy]; p2 = [p3[0], p3[1] - dy];
    }
    const lightEdge = isLightPalette(palette);
    const col = kind === 'grad' || kind === 'stopgrad' ? palette.danger : kind === 'loop' ? palette.warn : (lightEdge ? 'rgba(30,41,59,0.65)' : 'rgba(226,232,240,0.7)');
    ctx.save();
    ctx.globalAlpha *= ep;
    ctx.strokeStyle = col; ctx.lineWidth = kind === 'loop' ? 4 : 3.5;
    if (kind === 'grad') ctx.setLineDash([10, 8]);
    const drawn = clamp01(seg(localT, relOf(e.step), relOf(e.step) + 0.7));
    ctx.beginPath();
    const N = 40;
    for (let k = 0; k <= N * drawn; k++) {
      const pt = bezierPt(p0, p1, p2, p3, k / N);
      if (k === 0) ctx.moveTo(pt[0], pt[1]); else ctx.lineTo(pt[0], pt[1]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    if (drawn >= 1) {
      const pe = bezierPt(p0, p1, p2, p3, 0.97);
      arrowHead(ctx, p3[0], p3[1], Math.atan2(p3[1] - pe[1], p3[0] - pe[0]), 16, kind === 'data' ? (lightEdge ? '#1E293B' : '#E2E8F0') : col);
      // Flow packets
      const fwd = kind !== 'grad';
      for (let d = 0; d < 2; d++) {
        let u = ((localT * 0.42 + d * 0.5 + ei * 0.17) % 1);
        if (!fwd) u = 1 - u;
        if (kind === 'stopgrad') {
          // forward value passes; backward gradient bounces at the wall (u in 0.5..1 only)
          const ub = 0.55 + 0.45 * (1 - ((localT * 0.6 + d * 0.5) % 1));
          const bpnt = bezierPt(p0, p1, p2, p3, ub);
          ctx.fillStyle = palette.danger;
          ctx.beginPath(); ctx.arc(bpnt[0], bpnt[1] + 14, 5, 0, Math.PI * 2); ctx.fill();
        }
        const pt = bezierPt(p0, p1, p2, p3, u);
        drawGlowDot(ctx, pt[0], pt[1], 6, kind === 'grad' ? palette.danger : kind === 'loop' ? palette.warn : palette.primary);
      }
    }
    if (kind === 'stopgrad') {
      const m = bezierPt(p0, p1, p2, p3, 0.5);
      ctx.fillStyle = lightEdge ? (palette.trapBg || '#FEF2F2') : '#3B1424';
      roundRectPath(ctx, m[0] - 13, m[1] - 56, 26, 112, 6); ctx.fill();
      ctx.strokeStyle = palette.danger; ctx.lineWidth = 3; ctx.stroke();
      ctx.strokeStyle = withAlpha(palette.danger, 0.6); ctx.lineWidth = 2;
      for (let yy = -40; yy <= 40; yy += 20) { ctx.beginPath(); ctx.moveTo(m[0] - 13, m[1] + yy); ctx.lineTo(m[0] + 13, m[1] + yy); ctx.stroke(); }
      const dl = e.label || '.detach()';
      const dw = chipW(ctx, dl, `700 22px ${CODE_FONT}`, 18);
      const dcx = Math.min(m[0], b.x - 14 - dw / 2);
      drawChip(ctx, dcx, m[1] - 84, dl, { bg: palette.danger, fg: '#FFFFFF', font: `700 22px ${CODE_FONT}`, h: 40, align: 'center' });
    } else if (e.label) {
      const m = bezierPt(p0, p1, p2, p3, 0.5);
      const above = b.cx < a.cx - 20 ? 30 : -30;
      const isMath = /[\\_^]/.test(e.label);
      if (isMath) {
        const mb = mathBox(ctx, e.label, { size: 26 });
        ctx.fillStyle = lightEdge ? 'rgba(255,255,255,0.94)' : 'rgba(0,0,0,0.45)';
        roundRectPath(ctx, m[0] - mb.w / 2 - 12, m[1] + above - mb.asc - 8, mb.w + 24, mb.asc + mb.desc + 16, 10); ctx.fill();
        if (lightEdge) { ctx.strokeStyle = palette.cardBorder; ctx.lineWidth = 1.5; ctx.stroke(); }
        probeRect(ctx, m[0] - mb.w / 2 - 12, m[1] + above - mb.asc - 8, mb.w + 24, mb.asc + mb.desc + 16, 'edge');
        drawMath(ctx, e.label, m[0], m[1] + above, { size: 26, color: kind === 'data' ? palette.ink : col, align: 'center' });
      } else {
        drawChip(ctx, m[0], m[1] + above, e.label, { bg: lightEdge ? 'rgba(255,255,255,0.94)' : 'rgba(0,0,0,0.45)', stroke: lightEdge ? palette.cardBorder : null, fg: kind === 'data' ? palette.ink : col, font: `600 22px ${FONT}`, h: 38, align: 'center' });
      }
    }
    ctx.restore();
  });

  // Autoregressive loop
  if (scene.loop) {
    const lp = scene.loop;
    const a = geo[lp.from]; const b = geo[lp.to];
    const st = relOf(lp.step);
    const ep = fadeIn(localT, st, 0.5);
    if (a && b && ep > 0.01) {
      const above = (lp.route || 'above') === 'above';
      const yL = above ? Math.max(Y0 + 10, Math.min(a.y, b.y) - 70) : Math.min(Y1 - 10, Math.max(a.y + a.h, b.y + b.h) + 70);
      const p0 = above ? [a.cx, a.y] : [a.cx, a.y + a.h];
      const p3 = above ? [b.cx, b.y - 4] : [b.cx, b.y + b.h + 4];
      const bend = above ? -30 : 30;
      const p1 = [a.cx + 40, yL + bend]; const p2 = [b.cx - 40, yL + bend];
      ctx.save();
      ctx.globalAlpha *= ep;
      ctx.strokeStyle = palette.warn; ctx.lineWidth = 4; ctx.setLineDash([14, 8]);
      ctx.lineDashOffset = -localT * 40;
      ctx.beginPath(); ctx.moveTo(...p0); ctx.bezierCurveTo(...p1, ...p2, ...p3); ctx.stroke();
      ctx.setLineDash([]);
      arrowHead(ctx, p3[0], p3[1], above ? Math.PI / 2 : -Math.PI / 2, 16, palette.warn);
      const count = lp.count || 4;
      const k = 1 + (Math.floor(Math.max(0, localT - st) / 1.3) % count);
      const m = bezierPt(p0, p1, p2, p3, 0.5);
      const label = `${lp.label || 'k'} = ${k} / ${count}`;
      drawChip(ctx, m[0], m[1] - 2, label, { bg: palette.warn, fg: INK_DARK, font: `700 24px ${CODE_FONT}`, h: 44, align: 'center' });
      const pt = bezierPt(p0, p1, p2, p3, (localT * 0.5) % 1);
      drawGlowDot(ctx, pt[0], pt[1], 8, palette.warn);
      ctx.restore();
    }
  }

  // Nodes
  nodes.forEach((n) => {
    const g = geo[n.id];
    const p = reveal(localT, relOf(n.step));
    if (p <= 0.01) return;
    const col = nodeCol(n);
    const isNew = (n.step || 0) === act && localT - relOf(n.step) < 2.2;
    ctx.save();
    ctx.globalAlpha *= clamp01(p * 1.3);
    ctx.translate(g.cx, g.cy);
    ctx.scale(lerp(0.9, 1, p), lerp(0.9, 1, p));
    ctx.translate(-g.cx, -g.cy);
    if (isNew) {
      const pulse = 0.5 + 0.5 * Math.sin((localT - relOf(n.step)) * 6);
      ctx.strokeStyle = withAlpha(col, 0.35 + 0.3 * pulse); ctx.lineWidth = 3;
      roundRectPath(ctx, g.x - 10, g.y - 10, g.w + 20, g.h + 20, 26); ctx.stroke();
    }
    if (n.kind === 'op') {
      ctx.fillStyle = palette.card;
      ctx.beginPath(); ctx.arc(g.cx, g.cy, 46, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 4; ctx.stroke();
      drawMath(ctx, n.m || n.label || '+', g.cx, g.cy + 12, { size: 36, color: col, align: 'center' });
    } else if (n.kind === 'mlp') {
      drawRoundedCard(ctx, g.x, g.y, g.w, g.h, 22, palette.card, col, 3.5);
      const tl = layoutText(ctx, n.label || '', { maxW: g.w - 32, size: 28, minSize: 20, maxLines: 1, weight: 700 });
      drawTextBlock(ctx, tl, g.cx, g.y + 12, palette.ink, 'center');
      let top = g.y + 12 + tl.h;
      if (n.sub) {
        const sl = layoutText(ctx, n.sub, { maxW: g.w - 32, size: 20, minSize: 17, maxLines: 1, weight: 500 });
        drawTextBlock(ctx, sl, g.cx, top, palette.muted, 'center');
        top += sl.h;
      }
      const layers = n.layers || [3, 16, 1];
      const nx0 = g.x + 36; const nx1 = g.x + g.w - 36;
      const nyTop = top + 14; const nyBot = g.y + g.h - 38;
      const colsX = layers.map((_, i) => lerp(nx0, nx1, layers.length === 1 ? 0.5 : i / (layers.length - 1)));
      const shown = layers.map((c) => Math.min(c, 5));
      const nr = Math.max(4, Math.min(8, (nyBot - nyTop) / 14));
      const ny = (i, j) => (shown[i] === 1 ? (nyTop + nyBot) / 2 : lerp(nyTop + nr, nyBot - nr, j / (shown[i] - 1)));
      ctx.strokeStyle = withAlpha(col, 0.18); ctx.lineWidth = 1.2;
      for (let i = 0; i < layers.length - 1; i++) {
        for (let a2 = 0; a2 < shown[i]; a2++) for (let b2 = 0; b2 < shown[i + 1]; b2++) {
          ctx.beginPath(); ctx.moveTo(colsX[i], ny(i, a2)); ctx.lineTo(colsX[i + 1], ny(i + 1, b2)); ctx.stroke();
        }
      }
      const wave = ((localT - relOf(n.step)) * 1.1) % (layers.length + 1.5);
      layers.forEach((c, i) => {
        const lit = Math.max(0, 1 - Math.abs(wave - i));
        for (let j = 0; j < shown[i]; j++) {
          ctx.fillStyle = lit > 0.05 ? withAlpha(col, 0.45 + 0.55 * lit) : withAlpha(col, 0.45);
          ctx.beginPath(); ctx.arc(colsX[i], ny(i, j), nr, 0, Math.PI * 2); ctx.fill();
        }
        ctx.font = `600 18px ${CODE_FONT}`; ctx.fillStyle = palette.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(c), colsX[i], g.y + g.h - 20);
      });
    } else {
      const fill = n.kind === 'loss' ? withAlpha(palette.warn, 0.14) : palette.card;
      drawRoundedCard(ctx, g.x, g.y, g.w, g.h, n.kind === 'input' || n.kind === 'output' ? g.h / 2 : 20, fill, col, 3.5);
      const hasM = Boolean(n.m);
      const lines = [];
      if (n.label) lines.push('label');
      if (hasM) lines.push('m');
      if (n.sub) lines.push('sub');
      let y = g.cy - (lines.length - 1) * 19;
      if (n.label) {
        const tl = layoutText(ctx, n.label, { maxW: g.w - 32, size: hasM || n.sub ? 26 : 28, minSize: 18, maxLines: 1, weight: 700 });
        drawTextBlock(ctx, tl, g.cx, y - tl.h / 2, n.kind === 'loss' ? palette.warn : palette.ink, 'center');
        y += 38;
      }
      if (hasM) {
        const ms = fitMathSize(ctx, n.m, g.w - 32, { size: 30, minSize: 18 });
        const mb = mathBox(ctx, n.m, { size: ms });
        drawMath(ctx, n.m, g.cx, y + (mb.asc - mb.desc) / 2, { size: ms, color: col, align: 'center' });
        y += 38;
      }
      if (n.sub) {
        const sl = layoutText(ctx, n.sub, { maxW: g.w - 32, size: 20, minSize: 17, maxLines: 1, weight: 500 });
        drawTextBlock(ctx, sl, g.cx, y - sl.h / 2, palette.muted, 'center');
      }
    }
    ctx.restore();
  });

  // Step note caption
  if (notes.length && act >= 0) {
    const k = Math.min(act, notes.length - 1);
    const note = notes[k];
    if (note) {
      const np = fadeIn(localT, rels[k], 0.4);
      ctx.save();
      ctx.globalAlpha *= np;
      const lay = layoutText(ctx, note, { maxW: 1560, size: 30, minSize: 22, maxLines: 1, weight: 600 });
      const bw = lay.w + 72;
      const noteY = Math.min(870, BOT - (lay.h + 24));
      drawRoundedCard(ctx, W / 2 - bw / 2, noteY, bw, lay.h + 20, (lay.h + 20) / 2, palette.card, palette.secondary, 2.5);
      drawTextBlock(ctx, lay, W / 2, noteY + 10, palette.ink, 'center');
      ctx.restore();
    }
  }
}

// ── 15. worked_derivation ─────────────────────────────────────────────────
function renderWorkedDerivation(ctx, scene, localT, sceneDur, palette, env = {}) {
  drawTechHeader(ctx, scene, palette, localT);
  const lines = scene.lines || [];
  const order = scene.order || [
    ...(scene.givens?.length ? ['givens'] : []),
    ...lines.map(() => 'line'),
    ...(scene.result ? ['result'] : []),
    ...(scene.analogy ? ['analogy'] : []),
    ...(scene.trap ? ['trap'] : []),
  ];
  const rels = stepRels(scene, order.length, sceneDur);
  const act = activeIdx(localT, rels);
  const relFor = {};
  const lineRel = [];
  order.forEach((k, i) => { if (k === 'line') lineRel.push(rels[i]); else relFor[k] = rels[i]; });
  const activeKey = act >= 0 ? order[act] : null;
  const activeLine = activeKey === 'line' ? order.slice(0, act + 1).filter((k) => k === 'line').length - 1 : -1;
  const bp = fadeIn(localT, 0.1, 0.5);
  const lightDeriv = isLightPalette(palette);

  const side = Boolean(scene.givens?.length || scene.analogy || scene.trap);
  const LX = 72; const LW = side ? 1150 : 1776; const TOP = 156; const BOT = Math.min(930, (env.subtitleSafeY || 1080) - 20);
  ctx.save();
  ctx.globalAlpha *= bp;
  drawPanel(ctx, LX, TOP, LW, BOT - TOP, palette);
  ctx.restore();

  // Result box geometry
  let resH = 0;
  if (scene.result) resH = 150;
  const availTop = TOP + 34; const availBot = BOT - 24 - (resH ? resH + 18 : 0);

  // Uniform math size so "=" columns align
  const parts = lines.map((ln) => splitAtEquals(ln.m));
  let size = 54;
  let lay;
  for (;;) {
    const lhsW = Math.max(0, ...parts.map((p) => (p.lhs ? mathBox(ctx, p.lhs, { size }).w : 0)));
    const rhsW = Math.max(0, ...parts.map((p) => mathBox(ctx, p.hasEq ? p.rhs : p.lhs, { size }).w));
    const eqW = mathBox(ctx, '=', { size }).w + size * 0.6;
    const heights = lines.map((ln, i) => {
      const p = parts[i];
      const bl = mathBox(ctx, p.hasEq ? p.rhs : p.lhs, { size });
      const bL = p.lhs && p.hasEq ? mathBox(ctx, p.lhs, { size }) : { asc: 0, desc: 0 };
      return { asc: Math.max(bl.asc, bL.asc, size * 0.72), desc: Math.max(bl.desc, bL.desc, size * 0.26), note: ln.note ? 34 : 0 };
    });
    const totalH = heights.reduce((a, h) => a + h.asc + h.desc + h.note + 28, 0);
    const totalW = 96 + lhsW + eqW + rhsW;
    if ((totalW <= LW - 60 && totalH <= availBot - availTop) || size <= 30) { lay = { lhsW, rhsW, eqW, heights }; break; }
    size -= 2;
  }
  const alignX = LX + 110 + lay.lhsW;
  let y = availTop;
  lines.forEach((ln, i) => {
    const h = lay.heights[i];
    const rel = lineRel[i];
    const base = y + h.asc + 14;
    y += h.asc + h.desc + h.note + 28;
    if (rel === undefined || localT < rel) return;
    const p = parts[i];
    const wipe = easeOutCubic(seg(localT, rel, rel + 0.8));
    const isAct = i === activeLine;
    const col = ln.tone ? toneColor(palette, ln.tone) : palette.ink;
    ctx.save();
    ctx.globalAlpha *= isAct || activeLine < 0 ? 1 : 0.66;
    if (isAct) {
      if (lightDeriv) {
        drawHighlighter(ctx, LX + 16, base - h.asc - 12, LW - 32, h.asc + h.desc + h.note + 22, wipe, palette.activeBg || 'rgba(30, 64, 175, 0.10)');
      } else {
        ctx.fillStyle = withAlpha(palette.primary, 0.1);
        roundRectPath(ctx, LX + 16, base - h.asc - 12, LW - 32, h.asc + h.desc + h.note + 22, 14); ctx.fill();
      }
    }
    ctx.fillStyle = isAct ? palette.primary : (lightDeriv ? '#E2E8F0' : 'rgba(255,255,255,0.18)');
    ctx.beginPath(); ctx.arc(LX + 50, base - size * 0.3, 19, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = isAct ? (lightDeriv ? '#FFFFFF' : INK_DARK) : palette.ink; ctx.font = `700 20px ${CODE_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), LX + 50, base - size * 0.3 + 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(LX + 80, base - h.asc - 16, (LW - 90) * wipe, h.asc + h.desc + h.note + 30);
    ctx.clip();
    if (p.hasEq) {
      if (p.lhs) drawMath(ctx, p.lhs, alignX, base, { size, color: col, align: 'right' });
      drawMath(ctx, '=', alignX + lay.eqW / 2, base, { size, color: palette.muted, align: 'center' });
      drawMath(ctx, p.rhs, alignX + lay.eqW, base, { size, color: col });
    } else {
      drawMath(ctx, p.lhs, alignX + lay.eqW, base, { size, color: col });
    }
    if (ln.note) {
      const nl = layoutText(ctx, ln.note, { maxW: LW - (alignX + lay.eqW - LX) - 30, size: 23, minSize: 18, maxLines: 1, weight: 500 });
      drawTextBlock(ctx, nl, alignX + lay.eqW, base + h.desc + 4, palette.muted);
    }
    ctx.restore();
    ctx.restore();
  });

  if (scene.result && relFor.result !== undefined) {
    const rp = reveal(localT, relFor.result);
    if (rp > 0.01) {
      const ry = BOT - 24 - resH;
      ctx.save();
      ctx.globalAlpha *= rp;
      drawRoundedCard(ctx, LX + 24, ry, LW - 48, resH, 20, isLightPalette(palette) ? lightTint(palette.secondary) : withAlpha(palette.secondary, 0.12), palette.secondary, 4);
      ctx.font = `700 22px ${FONT}`; ctx.fillStyle = palette.secondary; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(scene.result.label || 'คำตอบ', LX + 52, ry + 38);
      const rs = fitMathSize(ctx, scene.result.m, LW - 120, { size: 60, minSize: 30 });
      const rb = mathBox(ctx, scene.result.m, { size: rs });
      drawMath(ctx, scene.result.m, LX + LW / 2, ry + 44 + (resH - 44) / 2 + (rb.asc - rb.desc) / 2, { size: rs, color: palette.ink, align: 'center' });
      ctx.restore();
    }
  }

  if (!side) return;
  const RX = LX + LW + 34; const RW = 1848 - RX;
  const cards = [];
  if (scene.givens?.length) cards.push({ key: 'givens', h: 84 + scene.givens.length * 58 });
  if (scene.analogy) cards.push({ key: 'analogy', h: scene.analogy.m ? 236 : 186 });
  if (scene.trap) cards.push({ key: 'trap', h: scene.trap.m ? 236 : 186 });
  const free = BOT - TOP - cards.reduce((a, c) => a + c.h, 0) - 20 * (cards.length - 1);
  const extra = Math.max(0, free / Math.max(1, cards.length));
  let cy = TOP;
  cards.forEach((c) => {
    const h = Math.min(c.h + extra, c.h + 80);
    const rel = relFor[c.key];
    const p = rel === undefined ? 1 : reveal(localT, rel);
    const y0 = cy; cy += h + 20;
    if (p <= 0.01) return;
    ctx.save();
    ctx.globalAlpha *= p;
    ctx.translate((1 - p) * 40, 0);
    if (c.key === 'givens') {
      drawRoundedCard(ctx, RX, y0, RW, h, 20, palette.card, palette.warn, 3);
      ctx.font = `700 24px ${FONT}`; ctx.fillStyle = palette.warn; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(scene.givensLabel || 'กำหนดให้ (Given)', RX + 28, y0 + 44);
      const rowH = (h - 70) / scene.givens.length;
      scene.givens.forEach((g, i) => {
        const yy = y0 + 64 + i * rowH + rowH / 2;
        const src = `${g.k} = ${g.v}`;
        const gs = fitMathSize(ctx, src, g.note ? RW * 0.55 : RW - 56, { size: 36, minSize: 22 });
        const gb = mathBox(ctx, src, { size: gs });
        drawMath(ctx, src, RX + 28, yy + (gb.asc - gb.desc) / 2, { size: gs, color: palette.ink });
        if (g.note) textMid(ctx, g.note, RX + RW - 24, yy, palette.muted, { maxW: RW * 0.4, size: 22, minSize: 17, maxLines: 1, weight: 500, align: 'right' });
      });
    } else {
      const isTrap = c.key === 'trap';
      const d = scene[c.key];
      const col = isTrap ? palette.danger : palette.secondary;
      drawRoundedCard(ctx, RX, y0, RW, h, 20, isTrap ? (lightDeriv ? (palette.trapBg || '#FEF2F2') : '#2F1422') : palette.card, col, isTrap ? 4 : 3);
      drawIcon(ctx, isTrap ? 'trap' : 'bolt', RX + 46, y0 + 42, 40, col, isTrap ? palette.warn : palette.warn);
      const ll = layoutText(ctx, d.label || (isTrap ? 'Common Trap' : 'ComEng Analogy'), { maxW: RW - 100, size: 26, minSize: 19, maxLines: 1, weight: 700 });
      drawTextBlock(ctx, ll, RX + 80, y0 + 42 - ll.h / 2, col);
      const tl = layoutText(ctx, d.text || '', { maxW: RW - 52, size: 26, minSize: 19, maxLines: 2, weight: 600 });
      drawTextBlock(ctx, tl, RX + 26, y0 + 78, isTrap ? (lightDeriv ? (palette.trapText || '#7F1D1D') : '#FFE4E6') : palette.ink);
      if (d.m) {
        const ms = fitMathSize(ctx, d.m, RW - 52, { size: 32, minSize: 20 });
        const mb = mathBox(ctx, d.m, { size: ms });
        drawMath(ctx, d.m, RX + 26, y0 + 78 + tl.h + 16 + mb.asc, { size: ms, color: col });
      }
    }
    ctx.restore();
  });
}

export const TECH_ARCHETYPES = {
  equation_dissection: renderEquationDissection,
  math_code_split: renderMathCodeSplit,
  circuit_signal_lab: renderCircuitSignalLab,
  arch_dataflow: renderArchDataflow,
  worked_derivation: renderWorkedDerivation,
};

// Expected explicit step count per technical archetype (validate.mjs mirrors this).
export function expectedSteps(scene) {
  switch (scene.type) {
    case 'equation_dissection': {
      const terms = normTerms(scene.terms);
      return terms.filter((t) => t.meaning || t.py).length + (scene.takeaway ? 1 : 0);
    }
    case 'math_code_split': return (scene.links || []).length;
    case 'circuit_signal_lab': return (scene.focus || []).length;
    case 'arch_dataflow': {
      const nodes = scene.nodes || []; const edges = scene.edges || [];
      return 1 + Math.max(0, ...nodes.map((n) => n.step || 0), ...edges.map((e) => e.step || 0), (scene.notes || []).length - 1, scene.loop ? scene.loop.step || 0 : 0);
    }
    case 'worked_derivation':
      return scene.order ? scene.order.length
        : (scene.givens?.length ? 1 : 0) + (scene.lines || []).length + (scene.result ? 1 : 0) + (scene.analogy ? 1 : 0) + (scene.trap ? 1 : 0);
    default: return null;
  }
}
