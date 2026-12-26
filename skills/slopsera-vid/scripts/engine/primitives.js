// Canvas 2D primitives for the lesson video: stage, cards, text blocks, subtitles. Pure functions of t.
import { probeGroup, probeIssue, probeRect } from './probe.js';

export const W = 1920;
export const H = 1080;

export const FONT = '"Sarabun", "Thonburi", "Sukhumvit Set", sans-serif';

export const PALETTE = {
  bgTop: '#FAFAF8',
  bgBot: '#F5F3F0',
  floor: '#E8E6E3',
  card: '#FFFFFF',
  cardBorder: '#E2E8F0',
  primary: '#1E40AF',
  ink: '#1E293B',
  muted: '#64748B',
  gear: 'rgba(30, 41, 59, 0.03)',
};

export function clamp01(x) {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

export function seg(t, a, b) {
  if (b <= a) return t >= b ? 1 : 0;
  return clamp01((t - a) / (b - a));
}

export function easeOutCubic(p) {
  const x = clamp01(p);
  return 1 - Math.pow(1 - x, 3);
}

export function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function drawRoundedCard(ctx, x, y, w, h, r, fill, stroke, lineWidth = 2.5) {
  ctx.save();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
  roundRectPath(ctx, x, y + 5, w, h, r);
  ctx.fill();
  ctx.fillStyle = fill;
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
  probeRect(ctx, x, y, w, h, 'card');
  ctx.restore();
}

export function drawGear(ctx, x, y, r, teeth, angle, fill) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = fill;
  ctx.beginPath();
  const outer = r * 1.18;
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.22;
    const a2 = a0 + step * 0.5;
    const a3 = a0 + step * 0.72;
    if (i === 0) ctx.moveTo(Math.cos(a0) * r, Math.sin(a0) * r);
    ctx.lineTo(Math.cos(a1) * outer, Math.sin(a1) * outer);
    ctx.lineTo(Math.cos(a2) * outer, Math.sin(a2) * outer);
    ctx.lineTo(Math.cos(a3) * r, Math.sin(a3) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let _paperTex = null;

function getPaperTexture() {
  if (_paperTex) return _paperTex;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.strokeStyle = 'rgba(30,41,59,0.035)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x <= W; x += 48) {
    g.moveTo(x + 0.5, 0);
    g.lineTo(x + 0.5, H);
  }
  for (let y = 0; y <= H; y += 48) {
    g.moveTo(0, y + 0.5);
    g.lineTo(W, y + 0.5);
  }
  g.stroke();
  const rng = mulberry32(0x5A17E1);
  g.fillStyle = 'rgba(30,41,59,0.028)';
  for (let i = 0; i < 600; i++) {
    const px = rng() * W;
    const py = rng() * H;
    const r = 0.8 + rng() * 1.4;
    g.fillRect(px, py, r, r);
  }
  _paperTex = c;
  return _paperTex;
}

export function drawCalmStage(ctx, t, progressRatio) {
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, PALETTE.bgTop);
  bg.addColorStop(1, PALETTE.bgBot);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(getPaperTexture(), 0, 0);

  drawGear(ctx, 1680, 220, 175, 12, t * 0.08, PALETTE.gear);
  drawGear(ctx, 210, 860, 145, 10, -t * 0.06, PALETTE.gear);

  ctx.fillStyle = PALETTE.floor;
  ctx.fillRect(0, 956, W, H - 956);
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  ctx.fillRect(0, H - 5, W, 5);
  ctx.fillStyle = PALETTE.primary;
  ctx.fillRect(0, H - 5, W * clamp01(progressRatio), 5);
}

const segmenter = new Intl.Segmenter('en', { granularity: 'word' });

export function wrapText(ctx, text, maxWidth) {
  const s = String(text || '').trim();
  if (!s) return [];
  if (ctx.measureText(s).width <= maxWidth) return [s];
  const lines = [];
  let line = '';
  for (const { segment } of segmenter.segment(s)) {
    const test = line + segment;
    if (line.trim() && ctx.measureText(test).width > maxWidth && segment.trim().length > 1) {
      lines.push(line.trim());
      line = segment.trimStart();
    } else {
      line = test;
    }
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

/** Shrinks until the text fits. It never cuts text: text that cannot fit is reported to the layout check. */
export function layoutText(ctx, text, { maxW, size = 30, minSize = 20, maxLines = 2, weight = 600 } = {}) {
  let s = size;
  for (;;) {
    ctx.font = `${weight} ${s}px ${FONT}`;
    const lines = wrapText(ctx, text, maxW);
    const fits = lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= maxW);
    if (fits || s <= minSize) {
      if (!fits) probeIssue(`text does not fit on screen: "${String(text).slice(0, 60)}"`);
      const lineH = Math.ceil(s * 1.35);
      return { lines, font: ctx.font, asc: s, lineH, h: lineH * lines.length };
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

export const SUBTITLE_SAFE_BOTTOM = 125;
const SUBTITLE_BAR_Y = H - 70;
const SUBTITLE_BAR_MAX_WIDTH = 1600;
const SUBTITLE_FONT_SIZE = 29;
const SUBTITLE_LINE_HEIGHT = 38;
const SUBTITLE_MAX_LINES = 2;

function drawSubtitleBar(ctx, text, fadeAlpha) {
  if (!text || fadeAlpha <= 0.01) return;
  probeGroup('subtitle', () => {
    ctx.save();
    ctx.globalAlpha = clamp01(fadeAlpha);
    ctx.font = `600 ${SUBTITLE_FONT_SIZE}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Every line is drawn. A cue that needs more than two lines makes the layout check fail.
    const lines = wrapText(ctx, text, SUBTITLE_BAR_MAX_WIDTH - 80);
    if (lines.length > SUBTITLE_MAX_LINES) probeIssue(`a subtitle needs ${lines.length} lines: "${text.slice(0, 60)}"`);

    const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const barW = Math.min(SUBTITLE_BAR_MAX_WIDTH, maxLineW + 84);
    const barH = lines.length * SUBTITLE_LINE_HEIGHT + 32;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    roundRectPath(ctx, (W - barW) / 2, SUBTITLE_BAR_Y - barH / 2, barW, barH, barH / 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    const textStartY = SUBTITLE_BAR_Y - ((lines.length - 1) * SUBTITLE_LINE_HEIGHT) / 2;
    lines.forEach((line, i) => ctx.fillText(line, W / 2, textStartY + i * SUBTITLE_LINE_HEIGHT));
    ctx.restore();
  });
}

export function renderSubtitle(ctx, subtitles, t, fadeDur = 0.15) {
  const sub = subtitles.find((s) => t >= s.start && t < s.end);
  if (!sub) return;
  drawSubtitleBar(ctx, sub.text, Math.min(seg(t - sub.start, 0, fadeDur), seg(sub.end - t, 0, fadeDur)));
}
